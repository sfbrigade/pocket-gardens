import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { build, mailToken, nodemailerMock } from '#test/helper.js';
import authRoutes from '#routes/api/auth/index.js';
import { options } from '#app.js';

test('application Better Auth cutover', async (t) => {
  const app = await build(t);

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
