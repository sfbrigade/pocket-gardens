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
  const confirm = (token) => app.inject({
    url: `/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: from, errorCallbackURL })}`,
    headers: { accept: 'text/html' },
  });
  async function request (email) {
    assert.equal((await post('/sign-in/magic-link', { email })).statusCode, 200);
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

  await t.test('banned login redirects and still consumes its token', async () => {
    const admin = await verifiedAdmin(app);
    const { user } = await verifiedUser(app);
    const token = await request(user.email);
    assert.equal((await post('/admin/ban-user', { userId: user.id }, admin.headers)).statusCode, 200);
    assertError(await confirm(token), 'BANNED_USER');
    assert.equal(await prisma.session.count({ where: { userId: user.id } }), 0);
    assert.equal((await post('/admin/unban-user', { userId: user.id }, admin.headers)).statusCode, 200);
    assertError(await confirm(token), 'INVALID_TOKEN');
  });
});
