import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { authenticate, build, mailToken, nodemailerMock } from '#test/helper.js';
import authRoutes from '#routes/api/auth/index.js';
import { options } from '#app.js';

test('application Better Auth cutover', async (t) => {
  const app = await build(t);

  await t.test('expired and admin-revoked sessions lose application access immediately', async () => {
    const adminHeaders = await authenticate(app, 'admin.user@test.com');
    const headers = await authenticate(app, 'regular.user@test.com');
    const userId = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
    const profile = headers => app.inject({ url: `/api/users/${userId}`, headers });
    assert.equal((await profile(headers)).statusCode, 200);
    assert.equal((await app.inject().post('/api/auth/admin/revoke-user-sessions')
      .headers({ origin: process.env.BASE_URL, ...adminHeaders })
      .payload({ userId })).statusCode, 200);
    assert.equal((await profile(headers)).statusCode, 401);
    const fresh = await authenticate(app, 'regular.user@test.com');
    assert.equal((await profile(fresh)).statusCode, 200);
    await app.prisma.session.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });
    assert.equal((await profile(fresh)).statusCode, 401);
  });

  await t.test('rejects magic-link requests from untrusted origins', async () => {
    const response = await app.inject().post('/api/auth/sign-in/magic-link')
      .headers({ origin: 'https://untrusted.example' })
      .payload({ email: 'regular.user@test.com' });
    assert.equal(response.statusCode, 403);
  });

  await t.test('magic-link verification requests never log a usable token', async (t) => {
    assert.equal((await app.inject().post('/api/auth/sign-in/magic-link')
      .headers({ origin: process.env.BASE_URL })
      .payload({ email: 'regular.user@test.com' })).statusCode, 200);
    const token = await mailToken(nodemailerMock.mock);
    const logs = [];
    const loggedApp = Fastify({ logger: { ...options.logger, stream: { write: line => logs.push(line) } } });
    t.after(() => loggedApp.close());
    loggedApp.decorate('auth', app.auth);
    await loggedApp.register(authRoutes, { prefix: '/api/auth' });
    const response = await loggedApp.inject(`/api/auth/magic-link/verify?token=${encodeURIComponent(token)}&callbackURL=/account`);
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, `${process.env.BASE_URL}/account`);
    assert.ok(response.headers['set-cookie']);
    assert.equal(logs.map(line => JSON.parse(line)).filter(line => line.req).length, 1);
    assert.equal(logs.some(line => line.includes(token)), false, 'Magic-link token leaked into access logs');
  });
});
