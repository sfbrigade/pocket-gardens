import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import registerApp from '#app.js';
import { authSecret } from '#test/helper.js';

test('OpenAPI distinguishes empty responses from JSON error responses', async (t) => {
  const overrides = { BASE_URL: 'http://localhost:3333', BETTER_AUTH_SECRET: authSecret };
  const previous = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, overrides);
  const app = Fastify();
  t.after(() => app.close());
  await registerApp(app, { prisma: { async $connect () {}, async $disconnect () {} } });
  await app.ready();
  const { info, paths } = app.swagger();
  assert.equal(info.title, 'Pocket Gardens API');
  assert.equal(paths['/api/users/{id}'].get.description, 'Returns a User object by id.');
  const remove = paths['/api/maintenance-records/{id}'].delete;
  for (const operation of [
    paths['/api/invites/'].post,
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
  assert.ok(paths['/api/invites/'].post.responses[404].content['application/json']);
});
