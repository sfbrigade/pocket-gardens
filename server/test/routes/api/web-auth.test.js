import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, mailToken, nodemailerMock, password, waitForMail } from '#test/helper.js';

test('web client authentication through the application routes', async (t) => {
  const app = await build(t);
  let cookie = '';
  let unavailableProfileId;
  // Exercise the web client's real request paths, bodies and error handling.
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async (url, options = {}) => {
    const requestURL = new URL(url, process.env.BASE_URL);
    if (!requestURL.pathname.startsWith('/api/')) return previousFetch(url, options);
    assert.notEqual(requestURL.pathname, '/api/users/me');
    const method = (options.method || 'GET').toUpperCase();
    if (method === 'GET' && unavailableProfileId && requestURL.pathname === `/api/users/${unavailableProfileId}`) {
      return Response.json({ message: 'Temporary profile read failure' }, { status: 503 });
    }
    const headers = Object.fromEntries(new Headers(options.headers));
    const result = await app.inject({
      method,
      url: requestURL.pathname + requestURL.search,
      headers: { ...headers, origin: process.env.BASE_URL, cookie },
      ...(options.body !== undefined ? { payload: options.body } : {}),
    });
    if (result.cookies.length) cookie = result.cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
    return new Response(result.statusCode === 204 ? null : result.body, { status: result.statusCode, headers: result.headers });
  };
  const { default: Api } = await import('../../../../client/src/Api.js');
  t.beforeEach(() => { cookie = ''; unavailableProfileId = undefined; });

  const { authClient } = await import('../../../../client/src/auth-client.js');
  async function currentProfile () {
    const { data, error } = await authClient.getSession();
    assert.ifError(error);
    return { data: data?.user ?? null };
  }

  async function loginProfile (email, password) {
    await Api.auth.login(email, password);
    return currentProfile();
  }

  async function confirmMagicLink (token, from = '/account?tab=profile#password') {
    const errorCallback = `/auth/magic-link?from=${encodeURIComponent(from)}`;
    const result = await app.inject({
      url: `/api/auth/magic-link/verify?${new URLSearchParams({ token, callbackURL: from, errorCallbackURL: errorCallback })}`,
      headers: { cookie, accept: 'text/html' },
    });
    assert.equal(result.statusCode, 302, result.body);
    const destination = new URL(result.headers.location);
    if (destination.searchParams.has('error')) {
      assert.equal(destination.pathname, '/auth/magic-link');
      assert.equal(destination.searchParams.get('from'), from);
      return { error: destination.searchParams.get('error') };
    }
    assert.equal(result.headers.location, `${process.env.BASE_URL}${from}`);
    if (result.cookies.length) cookie = result.cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
    return currentProfile();
  }

  await t.test('login emails retain the requested application destination and reject external destinations', async () => {
    const callbackURL = '/account?tab=profile#password';
    await Api.auth.sendMagicLink('regular.user@test.com', callbackURL);
    await waitForMail();
    const text = nodemailerMock.mock.getSentMail().at(-1).text;
    const link = new URL(text.match(/http[^\s]+/)[0]);
    assert.equal(link.pathname, '/auth/magic-link');
    assert.equal(link.searchParams.get('from'), callbackURL);
    const mailCount = nodemailerMock.mock.getSentMail().length;
    await assert.rejects(Api.auth.sendMagicLink('regular.user@test.com', 'https://untrusted.example/account'), { name: 'ApiError', message: 'Invalid callbackURL' });
    await waitForMail();
    assert.equal(nodemailerMock.mock.getSentMail().length, mailCount);
  });

  for (const action of ['verify-email', 'reset-password']) {
    await t.test(`${action} emails retain the login destination through confirmation`, async () => {
      const email = 'recovery.return@example.com';
      await Api.auth.register({ firstName: 'Return', lastName: 'Member', email, password });
      await waitForMail();
      nodemailerMock.mock.reset();
      const from = '/account?tab=profile#password';
      if (action === 'verify-email') {
        await Api.auth.sendVerificationEmail(email, `/login?from=${encodeURIComponent(from)}`);
      } else {
        await Api.passwords.reset(email, `/passwords/reset?from=${encodeURIComponent(from)}`);
      }
      await waitForMail();
      const text = nodemailerMock.mock.getSentMail().at(-1).text;
      const link = new URL(text.match(/http[^\s]+/)[0]);
      assert.equal(link.pathname, ({ 'reset-password': '/passwords/reset', 'verify-email': '/auth/verify-email', 'magic-link': '/auth/magic-link' }[action]));
      assert.equal(link.searchParams.get('from'), from);
      if (action === 'verify-email') {
        await Api.auth.verifyEmail(link.searchParams.get('token'));
        assert.equal((await loginProfile(email, password)).data.email, email);
      } else {
        await Api.passwords.update(link.searchParams.get('token'), `${password}Changed`);
        assert.equal((await app.prisma.account.findFirst({ where: { user: { email }, providerId: 'credential' } })) !== null, true);
      }
    });
  }

  await t.test('the registration form can request an email link without submitting a password and receive an application profile', async () => {
    const email = 'passwordless.web@example.com';
    const response = await Api.auth.register({
      registrationMethod: 'magic-link', firstName: 'Email', lastName: 'Member', email, password: '', callbackURL: '/account?tab=profile',
    });
    assert.equal(response.data.status, true);
    assert.equal(await app.prisma.user.count({ where: { email } }), 0);
    const token = await mailToken(nodemailerMock.mock);
    const link = new URL(nodemailerMock.mock.getSentMail().at(-1).text.match(/http[^\s]+/)[0]);
    assert.equal(link.searchParams.get('from'), '/account?tab=profile');
    const signedIn = await confirmMagicLink(token);
    assert.equal(signedIn.data.email, email);
    assert.equal(signedIn.data.firstName, 'Email');
    assert.equal(signedIn.data.emailVerified, true);
    assert.equal(signedIn.data.isAdmin, false);
    assert.equal(await app.prisma.account.count({ where: { userId: signedIn.data.id } }), 0);
    assert.equal((await currentProfile()).data.id, signedIn.data.id);
  });

  await t.test('a confirmed role update succeeds even when profile reads are unavailable', async () => {
    await loginProfile('admin.user@test.com', 'test');
    unavailableProfileId = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
    const promoted = await Api.users.setRole(unavailableProfileId, 'admin');
    assert.equal(promoted.data.user.role, 'admin');
    assert.equal((await app.prisma.user.findUnique({ where: { id: unavailableProfileId } })).role, 'admin');
    await assert.rejects(Api.users.get(unavailableProfileId), { name: 'ApiError', status: 503 });
  });

  await t.test('an invited user verifies their email and gains or loses admin access on their existing session', async () => {
    const email = 'invited@example.com';
    await loginProfile('admin.user@test.com', 'test');
    const invite = await Api.invites.create({ firstName: 'Invited', lastName: 'Person', email });
    await Api.auth.logout();
    process.env.VITE_FEATURE_REGISTRATION = 'false';
    const signup = await Api.auth.register({ firstName: 'Invited', lastName: 'Person', email, password, inviteId: invite.data.id });
    const token = await mailToken(nodemailerMock.mock);
    const userId = signup.data.user.id;
    assert.equal((await app.prisma.invite.findUnique({ where: { id: invite.data.id } })).acceptedById, userId);
    await loginProfile('admin.user@test.com', 'test');
    await assert.rejects(Api.users.setRole(userId, 'admin'), { name: 'ApiError', message: 'This user must verify their email before becoming an administrator.' });
    await Api.auth.logout();
    await Api.auth.verifyEmail(token);
    await loginProfile(email, password);
    const memberCookie = cookie;
    // Four synthetic sign-ins share one connection IP; rate limits have separate coverage.
    await app.prisma.rateLimit.deleteMany();
    await loginProfile('admin.user@test.com', 'test');
    const adminCookie = cookie;
    assert.equal((await Api.users.setRole(userId, 'admin')).data.user.role, 'admin');
    cookie = memberCookie;
    assert.equal((await currentProfile()).data.isAdmin, true);
    assert.equal((await Api.users.index()).status, 200, 'Promotion must apply without logging in again');
    cookie = adminCookie;
    assert.equal((await Api.users.setRole(userId, 'user')).data.user.role, 'user');
    cookie = memberCookie;
    assert.equal((await currentProfile()).data.isAdmin, false);
    await assert.rejects(Api.users.index(), { name: 'ApiError', status: 403 }, 'Demotion must apply without logging in again');
  });

  await t.test('the web client promotes verified users and demotes them through Better Auth', async () => {
    const admin = await loginProfile('admin.user@test.com', 'test');
    const memberId = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
    const pendingId = 'aa1fdcf6-a63c-454e-9775-2d6fd116fdb1';
    await app.prisma.user.update({ where: { id: pendingId }, data: { emailVerified: false } });
    assert.equal((await Api.users.get(memberId)).data.emailVerified, true);
    assert.equal((await Api.users.get(pendingId)).data.emailVerified, false);
    assert.equal((await Api.users.index()).data.find(user => user.id === pendingId).emailVerified, false);
    const promoted = await Api.users.setRole(memberId, 'admin');
    assert.equal(promoted.data.user.role, 'admin');
    assert.equal(promoted.data.user.emailVerified, true);
    assert.equal((await Api.users.setRole(memberId, 'user')).data.user.role, 'user');
    await assert.rejects(Api.users.setRole(pendingId, 'admin'), { name: 'ApiError', message: 'This user must verify their email before becoming an administrator.' });
    assert.equal((await currentProfile()).data.id, admin.data.id);
    await Api.auth.logout();
    await loginProfile('regular.user@test.com', 'test');
    await assert.rejects(Api.users.setRole(memberId, 'admin'));
    assert.equal((await app.prisma.user.findUnique({ where: { id: memberId } })).role, 'user');
  });

  await t.test('profile saves submit only editable profile fields and preserve credentials and roles', async () => {
    const member = await loginProfile('regular.user@test.com', 'test');
    const updated = await Api.users.update(member.data.id, {
      ...member.data,
      firstName: 'Updated',
      email: 'changed@example.com',
      password: 'NewPassword123!',
      isAdmin: true,
      emailVerified: false,
    });
    assert.equal(updated.data.firstName, 'Updated');
    assert.equal(updated.data.email, member.data.email);
    assert.equal(updated.data.isAdmin, false);
    assert.equal(updated.data.emailVerified, true);
    await Api.auth.logout();
    assert.equal((await loginProfile(member.data.email, 'test')).data.id, member.data.id);
  });

  await t.test('a verified administrator can log in, access admin routes and log out', async () => {
    const email = 'bootstrap@example.com';
    await app.auth.api.createUser({
      body: { name: 'First Admin', email, password, role: 'admin', data: { firstName: 'First', lastName: 'Admin', emailVerified: true } },
    });
    const login = await loginProfile(email, password);
    assert.equal(login.data.email, email);
    assert.equal(login.data.isAdmin, true);
    assert.equal((await Api.users.index()).status, 200);
    await Api.auth.logout();
    assert.equal((await currentProfile()).data, null);
  });

  for (const email of ['regular.user@test.com', 'admin.user@test.com']) {
    await t.test(`${email} can save a profile loaded by the web form`, async () => {
      const login = await loginProfile(email, 'test');
      const profile = await Api.users.get(login.data.id);
      const saved = await Api.users.update(login.data.id, { ...profile.data, firstName: 'Updated', password: '' });
      assert.equal(saved.status, 200);
      assert.equal(saved.data.firstName, 'Updated');
      assert.equal(saved.data.email, email);
      assert.equal(saved.data.isAdmin, login.data.isAdmin);
      assert.equal((await currentProfile()).data.firstName, 'Updated');
    });
  }

  await t.test('password recovery sends mail, resets the password and permits login', async () => {
    const email = 'bootstrap@example.com';
    await app.auth.api.createUser({
      body: { name: 'First Admin', email, password, role: 'admin', data: { firstName: 'First', lastName: 'Admin', emailVerified: true } },
    });
    await Api.passwords.reset(email);
    const token = await mailToken(nodemailerMock.mock);
    assert.ok(token);
    await loginProfile(email, password);
    await Api.passwords.update(token, `${password}Changed`);
    assert.equal((await currentProfile()).data, null, 'Password reset must revoke the old browser session');
    await assert.rejects(Api.passwords.update(token, password), { name: 'ApiError', message: 'This link is invalid or has expired. Please request a new one.' });
    await assert.rejects(Api.auth.login(email, password), { name: 'ApiError', message: 'Invalid email and/or password.' });
    const login = await loginProfile(email, `${password}Changed`);
    assert.equal(login.data.email, email);
  });

  await t.test('resetting another account preserves the current browser session', async () => {
    const login = await loginProfile('admin.user@test.com', 'test');
    await Api.passwords.reset('regular.user@test.com');
    await Api.passwords.update(await mailToken(nodemailerMock.mock), `${password}Changed`);
    assert.equal((await currentProfile()).data.id, login.data.id);
    await Api.auth.logout();
    assert.equal((await loginProfile('regular.user@test.com', `${password}Changed`)).data.email, 'regular.user@test.com');
  });

  await t.test('signup remains signed out until email verification, then returns the application profile', async () => {
    const email = 'new.user@example.com';
    const signup = await Api.auth.register({ email, password, firstName: 'New', lastName: 'User' });
    assert.equal(signup.data.token, null);
    assert.equal((await currentProfile()).data, null);
    await assert.rejects(Api.auth.login(email, password), { name: 'ApiError', message: 'Please verify your email before logging in.', code: 'EMAIL_NOT_VERIFIED' });
    await Api.auth.sendVerificationEmail(email);
    await Api.auth.verifyEmail(await mailToken(nodemailerMock.mock));
    const login = await loginProfile(email, password);
    assert.equal(login.data.email, email);
    assert.equal(login.data.isAdmin, false);
    assert.equal(login.data.user, undefined, 'The login screen needs the application profile, not the Better Auth wrapper');
  });

  await t.test('unknown reset addresses have the same public response', async () => {
    const known = await Api.passwords.reset('regular.user@test.com');
    const unknown = await Api.passwords.reset('unknown@example.com');
    assert.equal(known.error, null);
    assert.deepEqual(known.data, unknown.data);
  });

  await t.test('invalid credentials and expired links stay on the form instead of redirecting', async () => {
    const previousWindow = globalThis.window;
    globalThis.window = { location: '/login?from=/admin' };
    try {
      await assert.rejects(Api.auth.login('unknown@example.com', password), { name: 'ApiError', message: 'Invalid email and/or password.' });
      await assert.rejects(Api.auth.verifyEmail('invalid'), { name: 'ApiError', message: 'This link is invalid or has expired. Please request a new one.' });
      assert.equal((await confirmMagicLink('invalid')).error, 'INVALID_TOKEN');
      await assert.rejects(Api.auth.sendMagicLink('invalid'), error => error.name === 'ApiError' && typeof error.message === 'string' && error.message.length > 0);
      await assert.rejects(Api.passwords.update('invalid', password), { name: 'ApiError', message: 'This link is invalid or has expired. Please request a new one.' });
      assert.equal(globalThis.window.location, '/login?from=/admin');
    } finally {
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    }
  });

  await t.test('a magic email link establishes the browser session', async () => {
    const requested = await Api.auth.sendMagicLink('regular.user@test.com');
    assert.equal(requested.error, null);
    assert.equal((await currentProfile()).data, null, 'Requesting a link must not sign the browser in');
    const token = await mailToken(nodemailerMock.mock);
    const login = await confirmMagicLink(token);
    assert.equal(login.data.email, 'regular.user@test.com');
    assert.equal((await currentProfile()).data.id, login.data.id);
    assert.ok((await confirmMagicLink(token)).error);
    assert.equal((await currentProfile()).data.id, login.data.id, 'A failed link must preserve an existing session');
  });

  await t.test('expired magic links show a useful error without signing in', async () => {
    await Api.auth.sendMagicLink('regular.user@test.com');
    const token = await mailToken(nodemailerMock.mock);
    await app.prisma.verification.updateMany({ data: { expiresAt: new Date(0) } });
    assert.ok((await confirmMagicLink(token)).error);
    assert.equal((await currentProfile()).data, null);
  });

  await t.test('magic-link requests keep account eligibility private', async () => {
    const known = await Api.auth.sendMagicLink('regular.user@test.com');
    await mailToken(nodemailerMock.mock);
    const sentCount = nodemailerMock.mock.getSentMail().length;
    const unknown = await Api.auth.sendMagicLink('unknown@example.com');
    assert.equal(unknown.error, known.error);
    assert.deepEqual(unknown.data, known.data);
    assert.equal(nodemailerMock.mock.getSentMail().length, sentCount);
    assert.equal(await app.prisma.user.count({ where: { email: 'unknown@example.com' } }), 0);
  });

  await t.test('magic-link request rate limits produce a useful form error', async () => {
    for (let attempt = 0; attempt < 5; attempt++) await Api.auth.sendMagicLink('unknown@example.com');
    await assert.rejects(Api.auth.sendMagicLink('unknown@example.com'), { name: 'ApiError', message: 'Too many attempts. Please try again in a few minutes.' });
  });

  await t.test('native browser magic-link callbacks retain their redirects', async () => {
    const response = await app.inject({
      url: '/api/auth/magic-link/verify?token=invalid&callbackURL=/&errorCallbackURL=/auth/magic-link',
      headers: { accept: 'text/html' },
    });
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers.location, `${process.env.BASE_URL}/auth/magic-link?error=INVALID_TOKEN`);
    const explicitCallback = await app.inject({
      url: '/api/auth/magic-link/verify?token=invalid&callbackURL=/&errorCallbackURL=/auth/magic-link',
      headers: { accept: 'application/json' },
    });
    assert.equal(explicitCallback.statusCode, 302);
  });
});
