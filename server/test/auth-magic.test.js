import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import authRoutes from '#routes/api/auth/index.js';
import { cookieHeaders, build, mailToken, nodemailerMock, verifiedUser, waitForMail } from '#test/helper.js';

test('Better Auth magic links and native sessions', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  const mail = nodemailerMock.mock;
  const post = (path, payload, headers = {}) => app.inject().post(`/api/auth${path}`)
    .headers({ origin: process.env.BASE_URL, ...headers }).payload(payload);

  async function requestLink (email) {
    const response = await post('/sign-in/magic-link', { email });
    assert.equal(response.statusCode, 200, response.body);
    return mailToken(mail);
  }

  await t.test('a single-use token establishes a cookie session; bearer-only requests are denied', async () => {
    const { user } = await verifiedUser(app);
    const token = await requestLink(user.email);
    const stored = await prisma.verification.findMany();
    assert.equal(stored.length, 1);
    assert.ok(!JSON.stringify(stored[0]).includes(token), 'The raw token must not be recoverable from storage');
    const response = await app.inject(`/api/auth/magic-link/verify?token=${token}`);
    assert.equal(response.statusCode, 200);
    const headers = cookieHeaders(response);
    assert.ok(headers.cookie);
    assert.equal(response.headers['set-auth-token'], undefined);
    const bearer = response.json().token;
    assert.equal((await app.inject({ url: '/api/auth/get-session', headers: { authorization: `Bearer ${bearer}` } })).json(), null);
    assert.equal((await app.inject({ url: `/api/users/${user.id}`, headers: { authorization: `Bearer ${bearer}` } })).statusCode, 401);
    assert.equal((await app.inject({ url: '/api/auth/get-session', headers })).json().user.id, user.id);
    const replay = await app.inject(`/api/auth/magic-link/verify?token=${token}`);
    assert.equal(replay.statusCode, 302);
    assert.equal(new URL(replay.headers.location).searchParams.get('error'), 'INVALID_TOKEN');
    assert.equal((await post('/sign-out', {}, headers)).statusCode, 200);
    assert.equal((await app.inject({ url: '/api/auth/get-session', headers })).json(), null);
  });

  await t.test('unknown accounts receive an opaque response without mail or signup', async () => {
    const response = await post('/sign-in/magic-link', { email: 'unknown@example.com' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: true });
    await waitForMail();
    assert.equal(mail.getSentMail().length, 0);
    assert.equal(await prisma.user.count({ where: { email: 'unknown@example.com' } }), 0);
  });

  await t.test('pending unverified accounts prove ownership through magic links and revoke standing access', async () => {
    const { user } = await app.auth.api.createUser({
      body: { name: 'Test Person', email: 'pending@example.com', data: { firstName: 'Test', lastName: 'Person' } },
    });
    // Simulate standing access created before the mailbox owner proved ownership.
    const { test } = await app.auth.$context;
    const { session: oldSession } = await test.login({ userId: user.id });
    await prisma.account.create({ data: { userId: user.id, accountId: user.id, providerId: 'credential', password: 'stale-password' } });
    const token = await requestLink(user.email);
    assert.equal(mail.getSentMail().length, 1);
    const response = await app.inject(`/api/auth/magic-link/verify?token=${token}`);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().user.id, user.id);
    assert.equal(response.json().user.emailVerified, true);
    assert.equal(await prisma.account.count({ where: { userId: user.id } }), 0);
    assert.equal(await prisma.session.findUnique({ where: { id: oldSession.id } }), null);
    const headers = cookieHeaders(response);
    assert.equal((await app.inject({ url: '/api/auth/get-session', headers })).json().user.id, user.id);
  });

  await t.test('trusted proxies preserve separate client limits; direct callers cannot spoof them', async (t) => {
    const previous = process.env.TRUSTED_PROXIES;
    process.env.TRUSTED_PROXIES = '192.0.2.10, 192.0.2.11/32';
    let options;
    try {
      ({ options } = await import('../app.js?proxy-test'));
    } finally {
      if (previous === undefined) delete process.env.TRUSTED_PROXIES;
      else process.env.TRUSTED_PROXIES = previous;
    }
    const proxied = Fastify({ ...options, logger: false });
    t.after(() => proxied.close());
    proxied.decorate('auth', app.auth);
    await proxied.register(authRoutes, { prefix: '/api/auth' });
    const request = (remoteAddress, ip) => proxied.inject({
      method: 'POST',
      url: '/api/auth/sign-in/magic-link',
      remoteAddress,
      headers: { origin: process.env.BASE_URL, 'x-forwarded-for': ip, 'x-auth-client-ip': ip },
      payload: { email: 'unknown@example.com' },
    });
    for (let i = 1; i <= 6; i++) {
      assert.equal((await request('192.0.2.10', `198.51.100.${i}`)).statusCode, 200);
    }
    for (let i = 0; i < 4; i++) assert.equal((await request('192.0.2.11', '198.51.100.1')).statusCode, 200);
    assert.equal((await request('192.0.2.10', '198.51.100.1')).statusCode, 429);
    for (let i = 1; i <= 5; i++) {
      assert.equal((await request('203.0.113.1', `198.51.100.${i}`)).statusCode, 200);
    }
    assert.equal((await request('203.0.113.1', '198.51.100.99')).statusCode, 429);
  });
});
