import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from '#test/helper.js';

test('OpenAPI distinguishes empty responses from JSON error responses', async (t) => {
  const app = await build(t);
  const { info, paths } = app.swagger();
  assert.equal(info.title, 'Pocket Gardens API');
  assert.equal(paths['/api/users/{id}'].get.description, 'Returns a User object by id.');
  const remove = paths['/api/maintenance-records/{id}'].delete;
  for (const operation of [
    paths['/api/plots/'].post,
    paths['/api/plots/{id}'].patch,
    paths['/api/plots/{id}/edit'].get,
    paths['/api/plots/{id}/edit-access'].get,
    paths['/api/plots/submissions/{submissionId}'].get,
    remove,
  ]) {
    for (const status of [401, 403]) {
      assert.ok(operation.responses[status].description);
      assert.equal(operation.responses[status].content, undefined);
    }
  }
  assert.equal(paths['/api/plots/{id}'].get.responses[404].content, undefined);
  assert.equal(remove.responses[204].content, undefined);
  assert.equal(remove.responses[404].content, undefined);
  for (const status of [409, 422]) assert.ok(remove.responses[status].content['application/json']);
  assert.ok(paths['/api/invites/'].post.responses[404].content['application/json']);
});
