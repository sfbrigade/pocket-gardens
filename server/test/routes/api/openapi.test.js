import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import registerApp from '#app.js';
import { authSecret } from '#test/helper.js';

async function docsApp (t, mode) {
  const overrides = { BASE_URL: 'https://example.test', BETTER_AUTH_SECRET: authSecret, NODE_ENV: mode };
  const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  const app = Fastify();
  t.after(() => app.close());
  const prisma = {
    async $connect () {},
    async $disconnect () {},
    rateLimit: {
      async findMany () { return []; },
      async create ({ data }) { return data; },
    },
  };
  await registerApp(app, { prisma });
  await app.ready();
  return app;
}

test('OpenAPI distinguishes empty responses from JSON error responses', async (t) => {
  const app = await docsApp(t, 'test');
  const { info, paths } = app.swagger();
  assert.equal(info.title, 'Pocket Gardens API');
  assert.equal(paths['/api/users/{id}'].get.description, 'Returns a User object by id.');
  const remove = paths['/api/maintenance-records/{id}'].delete;
  for (const operation of [
    paths['/api/people/'].post,
    paths['/api/users/{id}'].get,
    paths['/api/plots/'].post,
    paths['/api/plots/carers'].get,
    paths['/api/plots/{id}'].patch,
    paths['/api/plots/{id}/edit'].get,
    paths['/api/plots/{id}/edit-access'].get,
    paths['/api/plots/submissions/{submissionId}'].get,
    paths['/api/maintenance-records/'].post,
    paths['/api/maintenance-records/{id}'].patch,
    remove,
  ]) {
    for (const status of [401, 403]) {
      assert.ok(operation.responses[status].description);
      assert.equal(operation.responses[status].content, undefined);
    }
  }
  for (const [routePath, methods] of Object.entries(paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      for (const [status, response] of Object.entries(operation.responses ?? {})) {
        const schema = response.content?.['application/json']?.schema;
        assert.notDeepEqual(schema?.enum, [null], `${method.toUpperCase()} ${routePath} ${status} should not use z.null()`);
      }
    }
  }
  assert.equal(paths['/api/plots/{id}'].get.responses[404].content, undefined);
  assert.equal(remove.responses[204].content, undefined);
  assert.equal(remove.responses[404].content, undefined);
  for (const status of [409, 422]) assert.ok(remove.responses[status].content['application/json']);
});

for (const [mode, enabled] of [['test', true], ['development', true], ['production', false], [undefined, false]]) {
  test(`Scalar exposes the Better Auth schema only in development and test (NODE_ENV=${mode})`, async (t) => {
    const app = await docsApp(t, mode);
    const schemaURL = '/api/auth/open-api/generate-schema';
    const reference = await app.inject('/api/reference/');
    assert.equal(reference.statusCode, 200);
    assert.equal(reference.body.includes(schemaURL), enabled, mode);
    assert.equal(app.swagger().paths['/api/auth/{*}'].get.description.includes('Select Better Auth'), enabled, mode);
    assert.equal((await app.inject('/api/reference/openapi.json')).statusCode, 200);
    assert.equal((await app.inject('/api/auth/reference')).statusCode, 404);
    const schema = await app.inject(schemaURL);
    assert.equal(schema.statusCode, enabled ? 200 : 404, schema.body.slice(0, 200));
    if (enabled) {
      const { paths } = schema.json();
      assert.ok(paths['/get-session'].get);
      assert.ok(paths['/sign-in/magic-link'].post);
      for (const path of [
        '/update-user',
        '/admin/update-user',
        '/admin/set-user-password',
        '/sign-up/email',
        '/sign-in/email',
        '/request-password-reset',
        '/reset-password',
        '/change-password',
        '/set-password',
        '/send-verification-email',
        '/verify-email',
      ]) assert.equal(paths[path], undefined);
    }
  });
}
