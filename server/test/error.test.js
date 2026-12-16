import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';

import { ValidationError } from '#lib/validation-error.js';
import errorPlugin from '#plugins/error.js';

test('the error handler normalizes application, Zod and Fastify validation failures', async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(errorPlugin);
  app.get('/custom', async () => { throw new ValidationError('phone', 'Invalid phone'); });
  app.get('/mixed', async () => {
    throw Object.assign(new Error('Invalid input'), {
      validation: [
        { params: { issue: { path: [0, 'name'], message: 'Invalid item' } } },
        { instancePath: '/email/domain', message: 'Invalid email' },
        { instancePath: '', params: { missingProperty: 'name' }, message: 'Required' },
        { params: {} },
        null,
      ],
    });
  });
  app.post('/ajv', {
    schema: { body: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } } },
  }, async () => ({}));

  const custom = await app.inject('/custom');
  assert.equal(custom.statusCode, 422);
  assert.deepEqual(custom.json().errors, [{ path: 'phone', message: 'Invalid phone' }]);
  const mixed = await app.inject('/mixed');
  assert.equal(mixed.statusCode, 422);
  assert.deepEqual(mixed.json(), {
    statusCode: 422,
    errors: [
      { path: '0', message: 'Invalid item' },
      { path: 'email', message: 'Invalid email' },
      { path: 'name', message: 'Required' },
      { path: 'body', message: 'Invalid value' },
      { path: 'body', message: 'Invalid value' },
    ],
  });
  const required = await app.inject({ method: 'POST', url: '/ajv', payload: {} });
  assert.equal(required.statusCode, 422);
  assert.equal(required.json().errors[0].path, 'title');
});

test('Fastify logs rethrown errors once and preserves their status and severity', async (t) => {
  const logs = [];
  const app = Fastify({ logger: { stream: { write: line => logs.push(JSON.parse(line)) } } });
  t.after(() => app.close());
  await app.register(errorPlugin);
  app.get('/failure', async () => { throw new Error('Unexpected'); });
  app.get('/conflict', async () => {
    throw Object.assign(new Error('Conflict'), { statusCode: 409, validation: [] });
  });
  assert.equal((await app.inject('/failure')).statusCode, 500);
  assert.equal((await app.inject('/conflict')).statusCode, 409);
  assert.deepEqual(logs.filter(log => log.err).map(log => [log.err.message, log.level]), [
    ['Unexpected', 50],
    ['Conflict', 30],
  ]);
});
