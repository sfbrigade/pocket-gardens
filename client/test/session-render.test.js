import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createRequestUser } from '../../server/models/user.js';

test('server-side rendering handles session serialization and redirects', async (t) => {
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    server: { middlewareMode: true, ws: false },
    appType: 'custom',
  });
  t.after(() => vite.close());
  const { render } = await vite.ssrLoadModule('/src/entry-server.jsx');
  const user = createRequestUser({
    id: '555740af-17e9-48a3-93b8-d5236dfd2c29',
    firstName: 'Demo',
    lastName: 'Gardener',
    email: 'demo@example.test',
    image: null,
    role: 'admin',
    emailVerified: true,
    banned: false,
    createdAt: new Date('2026-11-01'),
    updatedAt: new Date('2026-11-01'),
    banReason: 'private-ban-reason',
    accounts: [{ password: 'private-password-hash' }],
  });

  await t.test('signed-in page rendering serializes only public session fields', async () => {
    const context = { context: {} };
    const authSession = { user: { id: user.id }, session: { id: 'public-session-id', token: 'private-session-token', expiresAt: new Date('2026-12-01'), ipAddress: 'private-address' } };
    const page = await render({ url: '/', urlData: () => '/', user, authSession }, {}, context);
    assert.match(page.html, /Demo(?:<!-- -->)?!/);
    assert.equal(context.context.authContext.session.user.id, user.id);
    assert.equal(context.context.authContext.session.session.id, 'public-session-id');
    assert.doesNotMatch(JSON.stringify(context), /private-session-token|private-address/);
    const anonymous = { context: {} };
    const signedOut = await render({ url: '/', urlData: () => '/', user: null }, {}, anonymous);
    assert.doesNotMatch(signedOut.html, /Demo(?:<!-- -->)?!/);
    assert.equal(anonymous.context.authContext.session, null);
    assert.deepEqual(Object.keys(context.context.authContext), ['session']);
    assert.equal(context.context.authContext.session.user.imageUrl, null);
    assert.doesNotMatch(JSON.stringify(context), /private-password-hash|private-ban-reason|"accounts"|"banReason"/);
  });

  await t.test('omits inactive sessions on public pages', async () => {
    const context = { context: {} };
    const inactive = createRequestUser({ ...user, role: 'admin', firstName: 'X', banned: true });
    const page = await render({ url: '/', urlData: () => '/', user: inactive, authSession: { session: { id: 'inactive' } } }, {}, context);
    assert.equal(context.context.authContext.session, null);
    assert.doesNotMatch(page.html, /Demo/);
  });

  await t.test('rejects an unformatted user before embedding it in the page', async () => {
    const context = { context: {} };
    const rawUser = { id: user.id, emailVerified: true, banReason: 'private-ban-reason' };
    await assert.rejects(render({ url: '/', urlData: () => '/', user: rawUser, authSession: { session: { id: 'raw' } } }, {}, context), TypeError);
    assert.equal(context.context.authContext, undefined);
  });

  for (const [url, title, privateLink = false] of [
    ['/account', 'My Account'],
    ['/plots/garden/updates/new?quick=photo', 'Add an update'],
    ['/plots/garden/updates/record/edit', 'Edit update'],
    ['/auth/verify-email?token=test', 'Verify your email', true],
    ['/auth/magic-link?token=test', 'Log in with your email link', true],
    ['/passwords/reset/test', 'Set your password', true],
  ]) {
    await t.test(`renders page metadata before loading ${url}`, async () => {
      const { head } = await render({ url, urlData: () => url.split('?')[0], user, authSession: { session: { id: 'session-id' } } }, {}, { context: { env: { VITE_SITE_TITLE: 'Test site' } } });
      assert.ok(head.headTags.includes(`<title>${title} - Test site</title>`), head.headTags);
      assert.equal(head.headTags.includes('name="referrer" content="no-referrer"'), privateLink);
    });
  }

  for (const [url, requester, target] of [
    ['/admin/?page=2', null, '/login?from=%2Fadmin%2F%3Fpage%3D2'],
    ['/admin/users?page=2', null, '/login?from=%2Fadmin%2Fusers%3Fpage%3D2'],
    ['/account/profile', null, '/login?from=%2Faccount%2Fprofile'],
    ['/account/', null, '/login?from=%2Faccount%2F'],
    ['/admin/users', createRequestUser({ ...user, role: 'user' }), '/'],
    ['/admin', { ...user, emailVerified: false }, '/login?from=%2Fadmin'],
    ['/admin/plants/new', { ...user, banned: true }, '/login?from=%2Fadmin%2Fplants%2Fnew'],
    ['/admin/', user, '/admin/users'],
    ['/admin', user, '/admin/users'],
    ['/passwords/', user, '/passwords/forgot'],
    ['/passwords', null, '/passwords/forgot'],
  ]) {
    await t.test(`redirects ${url} to ${target} before serialization`, async () => {
      const redirect = t.mock.fn();
      const context = { context: {} };
      const result = await render({ url, urlData: () => url.split('?')[0], user: requester }, { redirect }, context);
      assert.equal(result, undefined);
      assert.deepEqual(redirect.mock.calls.map(call => call.arguments), [[target]]);
      assert.equal(context.context.authContext, undefined);
    });
  }
});
