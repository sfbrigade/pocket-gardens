import { test } from 'node:test';
import assert from 'node:assert/strict';
import { magicLinkConfirmationURL } from '../../../../client/src/auth-session.js';
import { build, mailToken, nodemailerMock, waitForMail } from '#test/helper.js';

test('web client authentication through the application routes', async (t) => {
  const app = await build(t);
  let cookie = '';
  // Exercise the web client's real request paths, bodies and error handling.
  const previousFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = previousFetch; });
  globalThis.fetch = async (url, options = {}) => {
    const requestURL = new URL(url, process.env.BASE_URL);
    if (!requestURL.pathname.startsWith('/api/')) return previousFetch(url, options);
    const method = (options.method || 'GET').toUpperCase();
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
  t.beforeEach(() => { cookie = ''; });

  const { authClient } = await import('../../../../client/src/auth-client.js');
  async function currentProfile () {
    const { data, error } = await authClient.getSession();
    assert.ifError(error);
    return data === null ? null : data.user;
  }

  async function confirmMagicLink (token, from = '/account?tab=profile#info') {
    const result = await app.inject({
      url: magicLinkConfirmationURL(token, from),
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

  async function loginProfile (email) {
    await Api.auth.sendMagicLink(email);
    const token = await mailToken(nodemailerMock.mock);
    return confirmMagicLink(token);
  }

  await t.test('login emails retain the requested application destination and reject external destinations', async () => {
    const callbackURL = '/account?tab=profile#info';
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

  await t.test('the registration form requests an email link and creates an application profile on confirmation', async () => {
    const email = 'passwordless.web@example.com';
    const response = await Api.auth.register({
      firstName: 'Jo Ann', lastName: 'de la Cruz', email, callbackURL: '/account?tab=profile',
    });
    assert.equal(response.data.status, true);
    assert.equal(await app.prisma.user.count({ where: { email } }), 0);
    const token = await mailToken(nodemailerMock.mock);
    const link = new URL(nodemailerMock.mock.getSentMail().at(-1).text.match(/http[^\s]+/)[0]);
    assert.equal(link.searchParams.get('from'), '/account?tab=profile');
    const signedIn = await confirmMagicLink(token, link.searchParams.get('from'));
    assert.equal(signedIn.email, email);
    assert.equal(signedIn.firstName, 'Jo Ann');
    assert.equal(signedIn.lastName, 'de la Cruz');
    const person = await app.prisma.person.findUniqueOrThrow({ where: { userId: signedIn.id } });
    assert.equal(person.firstName, signedIn.firstName);
    assert.equal(person.lastName, signedIn.lastName);
    assert.equal(signedIn.emailVerified, true);
    assert.equal(signedIn.isAdmin, false);
  });

  await t.test('the web client promotes verified users and demotes them through Better Auth', async () => {
    const admin = await loginProfile('admin.user@test.com');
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
    assert.equal((await currentProfile()).id, admin.id);
    await Api.auth.logout();
    await loginProfile('regular.user@test.com');
    await assert.rejects(Api.users.setRole(memberId, 'admin'));
    assert.equal((await app.prisma.user.findUnique({ where: { id: memberId } })).role, 'user');
  });

  await t.test('profile saves submit only editable profile fields and preserve roles', async () => {
    const member = await loginProfile('regular.user@test.com');
    const updated = await Api.users.update(member.id, {
      ...member,
      firstName: 'Updated',
      email: 'changed@example.com',
      isAdmin: true,
      emailVerified: false,
    });
    assert.equal(updated.data.firstName, 'Updated');
    assert.equal(updated.data.email, member.email);
    assert.equal(updated.data.isAdmin, false);
    assert.equal(updated.data.emailVerified, true);
    await Api.auth.logout();
    assert.equal((await loginProfile(member.email)).id, member.id);
  });

  await t.test('a magic email link establishes the browser session', async () => {
    const requested = await Api.auth.sendMagicLink('regular.user@test.com');
    assert.equal(requested.error, null);
    assert.equal(await currentProfile(), null, 'Requesting a link must not sign the browser in');
    const token = await mailToken(nodemailerMock.mock);
    const login = await confirmMagicLink(token);
    assert.equal(login.email, 'regular.user@test.com');
    assert.ok((await confirmMagicLink(token)).error);
    assert.equal((await currentProfile()).id, login.id, 'A failed link must preserve an existing session');
  });

  await t.test('magic-link request rate limits produce a useful form error', async () => {
    for (let attempt = 0; attempt < 5; attempt++) await Api.auth.sendMagicLink('unknown@example.com');
    await assert.rejects(Api.auth.sendMagicLink('unknown@example.com'), { name: 'ApiError', message: 'Too many attempts. Please try again in a few minutes.' });
  });
});
