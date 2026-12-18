import assert from 'node:assert/strict';
import { test } from 'node:test';

test('expired-session redirects preserve the application destination', async (t) => {
  const previousWindow = globalThis.window;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  t.mock.method(globalThis, 'fetch', async url => String(url).includes('/sign-in/email')
    ? Response.json({ code: 'EMAIL_NOT_VERIFIED' }, { status: 401 })
    : new Response(null, { status: 401, statusText: 'Unauthorized' }));

  const { default: Api } = await import('../src/Api.js');

  await t.test('a protected request retains the pathname, query, and fragment', async () => {
    globalThis.window = { location: { pathname: '/admin/users', search: '?page=2&search=Test', hash: '#selected' } };
    await assert.rejects(Api.users.get('member'));
    const target = new URL(window.location, 'https://app.example');
    assert.equal(target.pathname, '/login');
    assert.equal(target.searchParams.get('from'), '/admin/users?page=2&search=Test#selected');
  });

  await t.test('authentication errors stay on the form', async () => {
    const location = { pathname: '/login', search: '?from=%2Faccount', hash: '' };
    globalThis.window = { location };
    await assert.rejects(Api.auth.login('member@example.com', 'incorrect-password'), { code: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email before logging in.' });
    assert.equal(window.location, location);
  });

  await t.test('server-side requests reject without requiring a browser', async () => {
    delete globalThis.window;
    await assert.rejects(Api.users.get('member'), { message: 'Unauthorized' });
  });
});
