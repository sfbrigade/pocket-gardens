import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, mailToken, nodemailerMock, verifiedAdmin, verifiedUser } from '#test/helper.js';

test('browser magic-link error callbacks', async t => {
  const app = await build(t);
  const { prisma } = app;
  const mail = nodemailerMock.mock;
  const post = (path, payload, headers = {}) => app.inject().post(`/api/auth${path}`)
    .headers({ origin: process.env.BASE_URL, ...headers }).payload(payload);
  const from = '/account?tab=profile#info';
  const errorCallbackURL = `/auth/magic-link?from=${encodeURIComponent(from)}`;
  const confirm = (token, callbacks = {}) => app.inject({
    url: `/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: from, errorCallbackURL, ...callbacks })}`,
    headers: { accept: 'text/html' },
  });
  async function request (email, name) {
    assert.equal((await post('/sign-in/magic-link', { email, ...(name ? { name } : {}) })).statusCode, 200);
    return mailToken(mail);
  }
  function assertError (response, code) {
    assert.equal(response.statusCode, 302, response.body);
    const target = new URL(response.headers.location);
    assert.equal(target.origin, process.env.BASE_URL);
    assert.equal(target.pathname, '/auth/magic-link');
    assert.equal(target.searchParams.get('from'), from);
    assert.equal(target.searchParams.get('error'), code);
    assert.equal(response.headers['set-cookie'], undefined);
  }

  for (const name of [undefined, 'Test Person']) {
    await t.test(`banned ${name ? 'registration' : 'login'} redirects and still consumes its token`, async () => {
      const admin = await verifiedAdmin(app);
      const { user } = await verifiedUser(app);
      const token = await request(user.email, name);
      assert.equal((await post('/admin/ban-user', { userId: user.id }, admin.headers)).statusCode, 200);
      assertError(await confirm(token), 'BANNED_USER');
      assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0);
      assert.equal((await post('/admin/unban-user', { userId: user.id }, admin.headers)).statusCode, 200);
      assertError(await confirm(token), 'INVALID_TOKEN');
    });
  }

  await t.test('untrusted error callbacks are rejected before token redemption', async () => {
    const { user } = await verifiedUser(app);
    const token = await request(user.email);
    const before = await prisma.verification.findMany();
    const denied = await confirm(token, { errorCallbackURL: 'https://untrusted.example/callback' });
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.headers.location, undefined);
    assert.deepEqual(await prisma.verification.findMany(), before);
    const success = await confirm(token);
    assert.equal(success.statusCode, 302);
    assert.equal(success.headers.location, `${process.env.BASE_URL}${from}`);
    assert.ok(success.headers['set-cookie']);
  });
});
