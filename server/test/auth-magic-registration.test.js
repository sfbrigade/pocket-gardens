import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { build, mailToken, nodemailerMock, waitForMail } from '#test/helper.js';

test('passwordless registration', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  const mail = nodemailerMock.mock;
  const post = (path, body) => app.inject().post(`/api/auth${path}`)
    .headers({ origin: process.env.BASE_URL }).payload(body);
  const email = 'passwordless@example.com';
  const requestLink = (address = email, name = 'Email Member') => post('/sign-in/magic-link', {
    email: address, name,
  });
  const redeem = token => app.inject({
    url: `/api/auth/magic-link/verify?token=${token}`,
    headers: { accept: 'application/json' },
  });

  function assertNativeError (response, code) {
    assert.equal(response.statusCode, 302, response.body);
    const error = new URL(response.headers.location).searchParams.get('error');
    if (code) assert.equal(error, code);
    else assert.ok(error);
  }

  await t.test('creates a verified profile only on confirmation, with no credential account', async () => {
    const sent = await post('/sign-in/magic-link', { email, name: '  Email   Member  ' });
    assert.equal(sent.statusCode, 200, sent.body);
    assert.deepEqual(sent.json(), { status: true });
    assert.equal(await prisma.user.count({ where: { email } }), 0);
    assert.equal(await prisma.session.count(), 0);
    const token = await mailToken(mail);
    assert.ok(token);
    const stored = await prisma.verification.findFirst();
    assert.deepEqual(JSON.parse(stored.value), { type: 'magic-link', email, name: 'Email Member' });
    const response = await redeem(token);
    assert.equal(response.statusCode, 200, response.body);
    const user = response.json().user;
    assert.equal(user.firstName, 'Email');
    assert.equal(user.lastName, 'Member');
    assert.equal(user.image, null);
    assert.equal(user.name, 'Email Member');
    assert.equal(user.emailVerified, true);
    assert.equal(user.role, 'user');
    assert.equal(await prisma.account.count({ where: { userId: user.id } }), 0);
    const cookie = response.cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
    assert.ok(cookie);
    const headers = { cookie };
    assert.equal((await app.inject({ url: '/api/users/me', headers })).json().id, user.id);
    assert.equal((await app.inject({ url: '/api/users', headers })).statusCode, 403);
    assert.deepEqual((await app.inject({ url: '/api/plots/capabilities', headers })).json(), { canCreatePlot: true, canAssignCarers: false });
    const saved = await app.inject({
      method: 'POST',
      url: '/api/plots',
      headers,
      payload: { Latitude: 37.77, Longitude: -122.43, 'Location Description': 'Second tree well' },
    });
    assert.equal(saved.statusCode, 201, saved.body);
    assertNativeError(await redeem(token));
    await prisma.rateLimit.deleteMany();
    assert.equal((await post('/sign-in/magic-link', { email })).statusCode, 200);
    assert.equal((await redeem(await mailToken(mail))).statusCode, 200);
  });

  await t.test('rejects invalid names and cannot create accounts using a plain login request', async () => {
    for (const name of ['', 'SingleName', 'A Member', `Email ${'x'.repeat(31)}`]) {
      assert.equal((await requestLink(email, name)).statusCode, 400);
    }
    assert.equal(await prisma.user.count({ where: { email } }), 0);
    assert.equal((await post('/sign-in/magic-link', { email })).statusCode, 200);
    // Login requests for unknown addresses stay opaque and send no email.
    await waitForMail();
    assert.equal(mail.getSentMail().length, 0);
    const token = 'test-token-without-registration';
    const identifier = `magic-link:${createHash('sha256').update(token).digest('base64url')}`;
    await prisma.verification.create({
      data: {
        identifier,
        value: JSON.stringify({ type: 'magic-link', email }),
        expiresAt: new Date(Date.now() + 60_000),
      }
    });
    assertNativeError(await redeem(token), 'invalid_profile');
    assert.equal(await prisma.verification.findUnique({ where: { identifier } }), null);
    assert.equal(await prisma.user.count({ where: { email } }), 0);
  });

  await t.test('expired registration links use native token expiry without creating an account', async () => {
    assert.equal((await requestLink()).statusCode, 200);
    const token = await mailToken(mail);
    await prisma.verification.updateMany({ data: { expiresAt: new Date(0) } });
    const response = await redeem(token);
    assertNativeError(response, 'INVALID_TOKEN');
    assert.equal(await prisma.verification.count(), 0);
    assert.equal(await prisma.user.count({ where: { email } }), 0);
  });

  await t.test('existing accounts sign in without replacing their profile', async () => {
    const address = 'regular.user@test.com';
    const before = await prisma.user.findUnique({ where: { email: address } });
    assert.equal((await requestLink(address, 'Different Name')).statusCode, 200);
    const response = await redeem(await mailToken(mail));
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json().user.id, before.id);
    assert.equal(response.json().user.firstName, before.firstName);
    assert.equal(response.json().user.lastName, before.lastName);
  });

  await t.test('concurrent signup confirmation creates only one user and session', async () => {
    assert.equal((await requestLink()).statusCode, 200);
    const token = await mailToken(mail);
    const responses = await Promise.all([redeem(token), redeem(token)]);
    assert.equal(responses.filter(r => r.statusCode === 200).length, 1, responses.map(r => r.body).join('\n'));
    assert.equal(await prisma.user.count({ where: { email } }), 1);
    assert.equal(await prisma.session.count(), 1);
  });

  await t.test('native browser callback commits registration and sets a session before redirecting', async () => {
    assert.equal((await requestLink()).statusCode, 200);
    const token = await mailToken(mail);
    const response = await app.inject(`/api/auth/magic-link/verify?token=${token}&callbackURL=/account`);
    assert.equal(response.statusCode, 302, response.body);
    assert.equal(response.headers.location, `${process.env.BASE_URL}/account`);
    assert.ok(response.headers['set-cookie']);
    assert.equal(await prisma.user.count({ where: { email } }), 1);
    assert.equal(await prisma.session.count(), 1);
  });

  await t.test('disabled email delivery rejects registration without creating accounts', async () => {
    process.env.SMTP_ENABLED = 'false';
    assert.equal((await requestLink()).statusCode, 503);
    assert.equal(await prisma.user.count({ where: { email } }), 0);
  });
});
