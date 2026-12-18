import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import Fastify from 'fastify';
import { cookieHeaders, authenticate, build, mailToken, nodemailerMock } from '#test/helper.js';
import authRoutes from '#routes/api/auth/index.js';
import { options } from '#app.js';

test('application Better Auth cutover', async (t) => {
  const app = await build(t);

  await t.test('magic-link registration, login, and logout reach protected routes', async () => {
    assert.equal((await app.inject().post('/api/auth/sign-in/magic-link')
      .headers({ origin: process.env.BASE_URL })
      .payload({ email: 'person@example.com', name: 'Test Person' })).statusCode, 200);
    const token = await mailToken(nodemailerMock.mock);
    const login = await app.inject(`/api/auth/magic-link/verify?token=${token}`);
    assert.equal(login.statusCode, 200, login.body);
    const userId = login.json().user.id;
    const headers = cookieHeaders(login);
    const profile = await app.inject({ url: '/api/users/me', headers });
    assert.equal(profile.statusCode, 200, profile.body);
    assert.equal(profile.json().id, userId);
    assert.equal(profile.json().isAdmin, false);
    assert.equal((await app.inject({ url: '/api/users', headers })).statusCode, 403);
    assert.equal((await app.inject().post('/api/auth/sign-out')
      .headers({ origin: process.env.BASE_URL, ...headers })
      .payload({})).statusCode, 200);
    assert.equal((await app.inject({ url: '/api/users/me', headers })).statusCode, 204);
    assert.equal((await app.inject({ url: `/api/users/${userId}`, headers })).statusCode, 401);
  });

  await t.test('expired and admin-revoked sessions lose application access immediately', async () => {
    const adminHeaders = await authenticate(app, 'admin.user@test.com');
    const headers = await authenticate(app, 'regular.user@test.com');
    const userId = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
    assert.equal((await app.inject().post('/api/auth/admin/revoke-user-sessions')
      .headers({ origin: process.env.BASE_URL, ...adminHeaders })
      .payload({ userId })).statusCode, 200);
    assert.equal((await app.inject({ url: `/api/users/${userId}`, headers })).statusCode, 401);
    const expired = await authenticate(app, 'regular.user@test.com');
    await app.prisma.session.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });
    assert.equal((await app.inject({ url: `/api/users/${userId}`, headers: expired })).statusCode, 401);
  });

  await t.test('legacy endpoints and untrusted browser origins cannot authenticate', async () => {
    for (const path of ['/login', '/register']) {
      assert.equal((await app.inject().post(`/api/auth${path}`)
        .headers({ origin: process.env.BASE_URL })
        .payload({ email: 'regular.user@test.com' })).statusCode, 404);
    }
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
    await loggedApp.listen({ host: '127.0.0.1', port: 0 });
    const response = await new Promise((resolve, reject) => {
      request({ host: '127.0.0.1', port: loggedApp.server.address().port, path: `/api/auth/magic-link/verify?token=${encodeURIComponent(token)}&callbackURL=/account` }, res => {
        res.resume();
        res.on('end', () => resolve(res));
        res.on('error', reject);
      }).on('error', reject).end();
    });
    assert.equal(response.statusCode, 302);
    assert.equal(logs.map(line => JSON.parse(line)).filter(line => line.req).length, 1);
    assert.equal(logs.some(line => line.includes(token)), false, 'Magic-link token leaked into access logs');
  });

  await t.test('access log serializer excludes link tokens and headers', () => {
    for (const [url, route] of [
      ['/auth/magic-link?token=secret', '/auth/*'],
      ['/api/auth/magic-link/verify?token=secret&callbackURL=/', '/api/auth/*'],
      ['/api/users/123', '/api/users/:id'],
      ['/unknown/secret'],
      ['/malformed/%?token=secret'],
    ]) {
      assert.deepEqual(options.logger.serializers.req({ method: 'GET', url, routeOptions: { url: route }, ip: '127.0.0.1', headers: { authorization: 'secret' } }), {
        method: 'GET', url: route || '[unmatched]', remoteAddress: '127.0.0.1',
      });
    }
    assert.deepEqual(options.logger.serializers.req({ method: 'GET', url: '/raw/secret' }), {
      method: 'GET', url: '[unmatched]', remoteAddress: undefined,
    });
  });
});
