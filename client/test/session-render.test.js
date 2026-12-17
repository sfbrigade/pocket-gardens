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
    picture: null,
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
    assert.equal(anonymous.context.authContext.user, null);
    assert.ok(page.html);
    assert.equal(context.context.authContext.user.id, user.id);
    assert.equal(context.context.authContext.user.pictureUrl, null);
    assert.doesNotMatch(JSON.stringify(context), /private-password-hash|private-ban-reason|"accounts"|"banReason"/);
  });

  await t.test('rejects an unformatted user before embedding it in the page', async () => {
    const context = { context: {} };
    const rawUser = { id: user.id, banReason: 'private-ban-reason' };
    await assert.rejects(render({ url: '/', urlData: () => '/', user: rawUser }, {}, context), TypeError);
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
      const { head } = await render({ url, urlData: () => url.split('?')[0], user }, {}, { context: { env: { VITE_SITE_TITLE: 'Test site' } } });
      assert.ok(head.headTags.includes(`<title>${title} - Test site</title>`), head.headTags);
      assert.equal(head.headTags.includes('name="referrer" content="no-referrer"'), privateLink);
    });
  }

  const makeReply = () => {
    const redirects = [];
    return {
      redirects,
      redirect (to) {
        redirects.push(to);
      },
    };
  };

  await t.test('unauthenticated protected routes redirect to login with from parameter and return undefined', async () => {
    const adminReply = makeReply();
    const adminContext = { context: {} };
    const adminResult = await render({ url: '/admin/users?page=2', urlData: () => '/admin/users', user: null }, adminReply, adminContext);
    assert.equal(adminResult, undefined);
    assert.deepEqual(adminReply.redirects, ['/login?from=%2Fadmin%2Fusers%3Fpage%3D2']);
    assert.equal(adminContext.context.authContext, undefined);

    const accountReply = makeReply();
    const accountResult = await render({ url: '/account/profile', urlData: () => '/account/profile', user: null }, accountReply, { context: {} });
    assert.equal(accountResult, undefined);
    assert.deepEqual(accountReply.redirects, ['/login?from=%2Faccount%2Fprofile']);
  });

  await t.test('non-admin requests to admin routes redirect home and return undefined', async () => {
    const member = createRequestUser({
      id: '11111111-1111-4111-8111-111111111111',
      firstName: 'Regular',
      lastName: 'Gardener',
      email: 'member@example.test',
      picture: null,
      role: 'user',
      emailVerified: true,
      banned: false,
      createdAt: new Date('2026-11-01'),
      updatedAt: new Date('2026-11-01'),
    });
    const reply = makeReply();
    const result = await render({ url: '/admin/users', urlData: () => '/admin/users', user: member }, reply, { context: {} });
    assert.equal(result, undefined);
    assert.deepEqual(reply.redirects, ['/']);
  });

  for (const [url, requester, target] of [
    ['/admin/?page=2', null, '/login?from=%2Fadmin%2F%3Fpage%3D2'],
    ['/admin', { ...user, emailVerified: false }, '/'],
    ['/admin/plants/new', { ...user, banned: true }, '/'],
    ['/admin/', user, '/admin/users'],
    ['/account/', null, '/login?from=%2Faccount%2F'],
    ['/passwords/', user, '/passwords/forgot'],
  ]) {
    await t.test(`checks access before redirecting ${url} to ${target}`, async () => {
      const reply = makeReply();
      const context = { context: {} };
      const result = await render({ url, urlData: () => url.split('?')[0], user: requester }, reply, context);
      assert.equal(result, undefined);
      assert.deepEqual(reply.redirects, [target]);
      assert.equal(context.context.authContext, undefined);
    });
  }

  await t.test('canonical route redirects issue redirect and return undefined', async () => {
    const adminReply = makeReply();
    const adminResult = await render({ url: '/admin', urlData: () => '/admin', user }, adminReply, { context: {} });
    assert.equal(adminResult, undefined);
    assert.deepEqual(adminReply.redirects, ['/admin/users']);

    const passwordsReply = makeReply();
    const passwordsResult = await render({ url: '/passwords', urlData: () => '/passwords', user: null }, passwordsReply, { context: {} });
    assert.equal(passwordsResult, undefined);
    assert.deepEqual(passwordsReply.redirects, ['/passwords/forgot']);
  });
});
