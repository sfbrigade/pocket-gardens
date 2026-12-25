import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build, mailToken, nodemailerMock, waitForMail } from '#test/helper.js';

test('passwordless registration', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  const mail = nodemailerMock.mock;
  const post = (path, body) => app.inject().post(`/api/auth${path}`)
    .headers({ origin: process.env.BASE_URL }).payload(body);
  const email = 'passwordless@example.com';
  const requestLink = (address = email, name = 'Email Member') => post('/sign-in/magic-link', {
    email: address, name,
  });
  const redeem = token => app.inject({
    url: `/api/auth/magic-link/verify?token=${token}`,
    headers: { accept: 'application/json' },
  });

  function assertNativeError (response, code) {
    assert.equal(response.statusCode, 302, response.body);
    const error = new URL(response.headers.location).searchParams.get('error');
    assert.equal(error, code);
  }

  await t.test('rejects incomplete or invalid names before mailing', async () => {
    for (const name of ['SingleName', 'Jo Ann\n']) {
      assert.equal((await requestLink(email, name)).statusCode, 400);
    }
    await waitForMail();
    assert.equal(mail.getSentMail().length, 0);
    assert.equal(await prisma.verification.count(), 0);
  });

  await t.test('a login link cannot recreate an account deleted before confirmation', async () => {
    const email = 'regular.user@test.com';
    assert.equal((await post('/sign-in/magic-link', { email })).statusCode, 200);
    const token = await mailToken(mail);
    await prisma.user.delete({ where: { email } });
    assertNativeError(await redeem(token), 'invalid_profile');
    assert.equal(await prisma.verification.count(), 0);
    assert.equal(await prisma.user.count({ where: { email } }), 0);
  });

  await t.test('disabled email delivery rejects registration without creating accounts', async () => {
    process.env.SMTP_ENABLED = 'false';
    assert.equal((await requestLink()).statusCode, 503);
    assert.equal(await prisma.user.count({ where: { email } }), 0);
  });
});
