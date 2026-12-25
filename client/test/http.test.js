import assert from 'node:assert/strict';
import { test } from 'node:test';
import Api from '../src/Api.js';
import { errorMessage } from '../src/api-error.js';
import { request } from '../src/http.js';

test('bodyless actions and paginated reads send only the required options', async t => {
  const { signal } = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([], {
    headers: { Link: '</api/people?page=3>; rel="last"', 'X-Next-Offset': '25' },
  }));
  await request('/api/people/a%2Fb', { method: 'PATCH', signal });
  await request('/api/people/a%2Fb', { method: 'DELETE', signal });
  await Api.users.get('a/b', signal);
  const result = await Api.people.index(2, 'A & B', signal);
  await Api.plots.index({ offset: 0, north: 0, search: null }, signal);
  await Api.plots.photos('a/b', signal);
  assert.equal(Api.calculateLastPage(result, 2), 3);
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
    ['GET', '/api/people?page=2&search=A+%26+B'],
    ['GET', '/api/plots?north=0&offset=0&pageSize=100'],
    ['GET', '/api/plots/a%2Fb/photos'],
  ]);
});

test('Person updates encode the ID and forward PATCH data and cancellation signal', async t => {
  const data = { firstName: 'Avery' };
  const { signal } = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'person' }));

  await Api.people.update('a/b', data, signal);

  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, '/api/people/a%2Fb');
  assert.equal(options.method, 'PATCH');
  assert.equal(options.signal, signal);
  assert.deepEqual(options.headers, { Accept: 'application/json', 'Content-Type': 'application/json' });
  assert.equal(options.body, JSON.stringify(data));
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
