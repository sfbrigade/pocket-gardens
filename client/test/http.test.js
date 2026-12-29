import assert from 'node:assert/strict';
import { test } from 'node:test';
import Api from '../src/Api.js';
import { errorMessage } from '../src/api-error.js';
import { request } from '../src/http.js';

test('bodyless actions and paginated reads send only the required options', async t => {
  const { signal } = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([], {
    headers: { 'X-Next-Offset': '25' },
  }));
  await request('/api/people/a%2Fb', { method: 'PATCH', signal });
  await request('/api/people/a%2Fb', { method: 'DELETE', signal });
  await Api.users.get('a/b', signal);
  const result = await Api.people.index({ offset: 25, pageSize: 25, search: 'A & B' }, signal);
  await Api.plots.index({ offset: 0, north: 0, search: null }, signal);
  await Api.plots.photos('a/b', signal);
  assert.equal(result.headers['x-next-offset'], '25');
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url, options] }) => {
    assert.equal(options.signal, signal);
    assert.equal(options.credentials, 'same-origin');
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    assert.equal(options.body, undefined);
    return [options.method, url];
  }), [
    ['PATCH', '/api/people/a%2Fb'],
    ['DELETE', '/api/people/a%2Fb'],
    ['GET', '/api/users/a%2Fb'],
    ['GET', '/api/people?offset=25&pageSize=25&search=A+%26+B'],
    ['GET', '/api/plots?north=0&offset=0&pageSize=100'],
    ['GET', '/api/plots/a%2Fb/photos'],
  ]);
});

test('non-JSON failures retain status, malformed successes reject, cancellation survives', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('<html>', { status: 502, statusText: 'Bad Gateway' }));
  await assert.rejects(Api.users.get('member'), error => {
    assert.equal(error.status, 502);
    assert.equal(error.message, 'Bad Gateway');
    assert.equal(errorMessage(error, 'Fallback'), 'Fallback');
    return true;
  });

  fetch.mock.mockImplementation(async () => new Response('<html>'));
  await assert.rejects(Api.users.get('member'), error => {
    assert.equal(error.code, 'INVALID_RESPONSE');
    assert.equal(errorMessage(error, 'Fallback'), 'Fallback');
    return true;
  });

  fetch.mock.mockImplementation(async () => Response.json({ message: 'Server detail' }, { status: 409 }));
  await assert.rejects(Api.users.get('member'), error => {
    assert.equal(error.status, 409);
    assert.equal(errorMessage(error, 'Fallback'), 'Server detail');
    return true;
  });

  const before = fetch.mock.calls.length;
  await assert.rejects(Api.users.get('member', AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(fetch.mock.calls.length, before);

  const controller = new AbortController();
  const reason = new DOMException('Timed out', 'TimeoutError');
  fetch.mock.mockImplementation((_, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const pending = Api.users.get('member', controller.signal);
  controller.abort(reason);
  await assert.rejects(pending, caught => caught === reason);
});

test('asset previews preserve existing query parameters and leave other photo URLs alone', () => {
  const photo = '/api/assets/plot_photos/1/file/a.jpg';
  assert.equal(Api.assets.variantUrl(photo, 160), `${photo}?w=160`);
  assert.equal(Api.assets.variantUrl(`${photo}?foo=1`, 640), `${photo}?foo=1&w=640`);
  assert.equal(Api.assets.variantUrl('/cover.jpg', 160), '/cover.jpg');
  assert.equal(Api.assets.variantUrl('blob:http://localhost/abc', 160), 'blob:http://localhost/abc');
  assert.equal(Api.assets.variantUrl(null, 160), null);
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
  await assert.rejects(Api.assets.upload(url, headers, file, signal), error => {
    assert.equal(error.status, 401);
    assert.equal(errorMessage(error, 'Custom upload guidance'), 'Custom upload guidance');
    return true;
  });
  assert.equal(window.location, location);
  assert.deepEqual(fetch.mock.calls[0].arguments, [url, { method: 'PUT', body: file, headers, signal, credentials: 'omit' }]);
});
