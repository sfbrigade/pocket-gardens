import assert from 'node:assert/strict';
import { test } from 'node:test';
import Api from '../src/Api.js';

test('bodyless actions and paginated reads send only the required options', async t => {
  const { signal } = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([], {
    headers: { Link: '</api/people?page=3>; rel="last"', 'X-Next-Offset': '25' },
  }));
  await Api.invites.resend('a/b', signal);
  await Api.invites.revoke('a/b', signal);
  const result = await Api.people.index(2, 'A & B', signal);
  await Api.plots.index({ offset: 0, north: 0, search: null }, signal);
  assert.equal(Api.calculateLastPage(result, 2), 3);
  assert.equal(result.headers['x-next-offset'], '25');
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url, options] }) => {
    assert.equal(options.signal, signal);
    assert.equal(options.credentials, 'same-origin');
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    assert.equal(options.body, undefined);
    return [options.method, url];
  }), [
    ['PATCH', '/api/invites/a%2Fb/resend'],
    ['DELETE', '/api/invites/a%2Fb'],
    ['GET', '/api/people?page=2&search=A+%26+B'],
    ['GET', '/api/plots?north=0&offset=0&pageSize=100'],
  ]);
});

test('non-JSON failures retain status, malformed successes reject, cancellation survives', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('<html>', { status: 502, statusText: 'Bad Gateway' }));
  await assert.rejects(Api.users.get('member'), { status: 502, message: 'Bad Gateway' });
  fetch.mock.mockImplementation(async () => new Response('<html>'));
  await assert.rejects(Api.users.get('member'), { code: 'INVALID_RESPONSE' });
  fetch.mock.mockImplementation(async (_, { signal }) => signal.throwIfAborted());
  await assert.rejects(Api.users.get('member', AbortSignal.abort()), { name: 'AbortError' });
});

test('storage uploads use only signed headers and never redirect to login', async t => {
  const url = 'https://storage.example/photo?signature=signed';
  const file = new Blob(['image']);
  const headers = { 'Content-Type': 'image/png' };
  const { signal } = new AbortController();
  const location = { pathname: '/account' };
  globalThis.window = { location };
  t.after(() => { delete globalThis.window; });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
  await assert.rejects(Api.assets.upload(url, headers, file, signal), { status: 401 });
  assert.equal(window.location, location);
  assert.deepEqual(fetch.mock.calls[0].arguments, [url, { method: 'PUT', body: file, headers, signal, credentials: 'omit' }]);
});
