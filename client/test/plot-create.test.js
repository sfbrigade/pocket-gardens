import assert from 'node:assert/strict';
import { test } from 'node:test';
import Api from '../src/Api.js';
import { ApiError, formErrors } from '../src/api-error.js';

test('plot creation errors retain recovery information and field validation', async (t) => {
  const issue = { path: 'plants', message: 'Select a plant' };
  const responses = [
    Response.json({ message: 'Already saved', plotId: 'pg_saved' }, { status: 409 }),
    Response.json({ errors: [issue, issue, { path: 'Photos', message: 'Limit 10 MiB' }] }, { status: 422 }),
    new Response(null, { status: 404 }),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  await assert.rejects(Api.plots.create({}), { name: 'ApiError', status: 409, plotId: 'pg_saved', message: 'Already saved' });
  await assert.rejects(Api.plots.create({}), error => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.issues.length, 3);
    assert.deepEqual(formErrors(error), { plants: 'Select a plant', Photos: 'Limit 10 MiB' });
    return true;
  });
  await assert.rejects(Api.plots.getSubmission('missing'), /No saved garden was found/);
});
