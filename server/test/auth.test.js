import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, verifiedUser } from '#test/helper.js';

test('Better Auth passwordless foundation', async (t) => {
  const app = await build(t);
  const { prisma } = app;

  await t.test('an unauthenticated request has no session', async () => {
    const response = await app.inject('/api/auth/get-session');
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.json(), null);
    assert.equal(await prisma.session.count(), 0);
  });

  await t.test('native user admission validates profiles without rewriting trusted admin input', async () => {
    const body = {
      name: 'Preferred display name',
      email: 'bootstrap@example.com',
      role: 'admin',
      data: { firstName: 'First', lastName: 'Admin', emailVerified: true },
    };
    await assert.rejects(app.auth.api.createUser({ body: { ...body, data: { ...body.data, firstName: '' } } }), { statusCode: 403 });
    assert.equal(await prisma.user.count({ where: { email: body.email } }), 0);
    const { user } = await app.auth.api.createUser({ body });
    assert.equal(user.name, body.name);
    assert.equal(user.emailVerified, true);
    assert.equal(user.role, 'admin');
  });

  await t.test('password and standalone email-verification endpoints are disabled', async () => {
    for (const [method, path, payload] of [
      ['POST', '/sign-up/email', { firstName: 'Test', lastName: 'Person', email: 'person@example.com', password: 'a sufficiently long passphrase' }],
      ['POST', '/sign-in/email', { email: 'regular.user@test.com', password: 'test' }],
      ['POST', '/request-password-reset', { email: 'regular.user@test.com' }],
      ['GET', '/reset-password/old-link?callbackURL=/account'],
      ['POST', '/verify-password', { password: 'unused' }],
      ['POST', '/reset-password', { token: 'invalid', newPassword: 'a sufficiently long passphrase' }],
      ['POST', '/change-password', { currentPassword: 'old', newPassword: 'a sufficiently long passphrase' }],
      ['POST', '/set-password', { newPassword: 'a sufficiently long passphrase' }],
      ['POST', '/send-verification-email', { email: 'regular.user@test.com' }],
      ['GET', '/verify-email?token=invalid'],
    ]) {
      const response = await app.inject({
        method,
        url: `/api/auth${path}`,
        headers: { origin: process.env.BASE_URL },
        ...(payload ? { payload } : {}),
      });
      assert.equal(response.statusCode, 404, `${method} ${path}: ${response.body}`);
    }
  });

  await t.test('self-service email changes are unavailable', async () => {
    const member = await verifiedUser(app);
    const response = await app.inject().post('/api/auth/change-email')
      .headers({ origin: process.env.BASE_URL, ...member.headers })
      .payload({ newEmail: 'changed@example.com' });
    assert.equal(response.statusCode, 400, response.body);
    assert.equal((await prisma.user.findUnique({ where: { id: member.user.id } })).email, member.user.email);
    assert.equal((await app.inject().post('/api/auth/update-user')
      .headers({ origin: process.env.BASE_URL, ...member.headers })
      .payload({ email: 'changed@example.com' })).statusCode, 404);
  });
});
