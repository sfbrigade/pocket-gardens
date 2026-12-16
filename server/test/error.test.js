import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { serializerCompiler } from 'fastify-zod-openapi';

import { ValidationError } from '#lib/validation-error.js';
import errorPlugin from '#plugins/error.js';

test('the error handler normalizes application, Zod and Fastify validation failures', async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(errorPlugin);
  app.setSerializerCompiler(serializerCompiler);
  app.get('/custom', { schema: { response: { 422: app.ValidationErrorSchema } } }, async () => {
    throw new ValidationError(0, 'Invalid item');
  });
  app.get('/mixed', async () => {
    throw Object.assign(new Error('Invalid input'), {
      validation: [
        { params: { issue: { path: [0, 'name'], message: 'Invalid item' } } },
        { params: { issue: { path: [], message: 'Invalid body' } }, instancePath: '/' },
        { instancePath: '/email/domain', message: 'Invalid email' },
        { instancePath: '//nested', message: 'Invalid field' },
        null,
      ],
    });
  });
  app.post('/ajv', {
    schema: { body: { type: 'object', required: ['title'], properties: { title: { type: 'string' }, 'a/b~1': { type: 'number' } } } },
  }, async () => ({}));

  const custom = await app.inject('/custom');
  assert.equal(custom.statusCode, 422);
  assert.deepEqual(custom.json().errors, [{ path: '0', message: 'Invalid item' }]);
  const mixed = await app.inject('/mixed');
  assert.equal(mixed.statusCode, 422);
  assert.deepEqual(mixed.json(), {
    statusCode: 422,
    errors: [
      { path: '0', message: 'Invalid item' },
      { path: 'body', message: 'Invalid body' },
      { path: 'email', message: 'Invalid email' },
      { path: '', message: 'Invalid field' },
      { path: 'body', message: 'Invalid value' },
    ],
  });
  const required = await app.inject({ method: 'POST', url: '/ajv', payload: {} });
  assert.equal(required.statusCode, 422);
  assert.equal(required.json().errors[0].path, 'title');
  const escaped = await app.inject({ method: 'POST', url: '/ajv', payload: { title: 'OK', 'a/b~1': 'invalid' } });
  assert.equal(escaped.statusCode, 422);
  assert.equal(escaped.json().errors[0].path, 'a/b~1');
});

test('Fastify logs rethrown errors once and preserves their status and severity', async (t) => {
  const consoleError = t.mock.method(console, 'error', () => {});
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
  assert.equal(consoleError.mock.callCount(), 0);
  assert.deepEqual(logs.filter(log => log.err).map(log => [log.err.message, log.level]), [
    ['Unexpected', 50],
    ['Conflict', 30],
  ]);
});
