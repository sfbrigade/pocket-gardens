import assert from 'node:assert/strict';
import { test } from 'node:test';
import Api from '../src/Api.js';

test('maintenance deletion accepts already-removed records and surfaces conflicts', async (t) => {
  let status = 404;
  const { signal } = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'DELETE');
    assert.equal(url, '/api/maintenance-records/visit');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.equal(options.signal, signal);
    assert.deepEqual(JSON.parse(options.body), { version: 1 });
    return new Response(null, { status });
  });

  assert.equal((await Api.maintenance.remove('visit', 1, signal)).status, 404);
  status = 204;
  assert.deepEqual(await Api.maintenance.remove('visit', 1, signal), { data: null, status, headers: {} });
  status = 409;
  await assert.rejects(Api.maintenance.remove('visit', 1, signal), { name: 'ApiError', status });
});
