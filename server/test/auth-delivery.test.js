import { test } from 'node:test';
import assert from 'node:assert/strict';
import mailer from '#lib/mailer.js';
import { build, nodemailerMock } from '#test/helper.js';

test('Better Auth email delivery policy', async (t) => {
  const app = await build(t);
  const { auth } = app;
  const mail = nodemailerMock.mock;
  const post = (path, payload) => app.inject().post(`/api/auth${path}`)
    .headers({ origin: process.env.BASE_URL }).payload(payload);
  const { logger } = await auth.$context;
  const email = 'regular.user@test.com';

  await t.test('/sign-in/magic-link responds before SMTP completes and delivers a usable link', async (t) => {
    const gate = Promise.withResolvers();
    const send = mailer.send;
    let started = false;
    let delivery;
    t.mock.method(mailer, 'send', async (options) => {
      started = true;
      await gate.promise;
      delivery = send(options);
      return delivery;
    });
    let eligible;
    const request = post('/sign-in/magic-link', { email }).then(response => { eligible = response; });
    try {
      await t.waitFor(() => assert.ok(started), { timeout: 5000 });
      const unknown = await post('/sign-in/magic-link', { email: 'unknown@example.com' });
      await t.waitFor(() => assert.ok(eligible), { timeout: 5000 });
      assert.equal(eligible.statusCode, 200, eligible.body);
      assert.equal(unknown.statusCode, eligible.statusCode);
      assert.deepEqual(unknown.json(), eligible.json());
      assert.equal(mail.getSentMail().length, 0);
    } finally {
      gate.resolve();
      await request;
      await delivery;
    }
    assert.equal(mail.getSentMail().length, 1);
    const link = new URL(mail.getSentMail()[0].text.match(/http[^\s]+/)[0]);
    assert.equal(link.origin, new URL(process.env.BASE_URL).origin);
    assert.equal(link.pathname, '/auth/magic-link');
    const token = link.searchParams.get('token');
    assert.ok(token);
    const redeemed = await app.inject(`/api/auth/magic-link/verify?token=${encodeURIComponent(token)}`);
    assert.equal(redeemed.statusCode, 200, redeemed.body);
  });

  for (const smtpEnabled of [false, true]) {
    await t.test(`/sign-in/magic-link hides ${smtpEnabled ? 'delivery failures' : 'disabled SMTP'}`, async (t) => {
      const warnings = t.mock.method(logger, 'warn', () => {});
      t.mock.method(mailer, 'send', async () => {
        throw new Error(`Transport failed for ${email} with secret-token`);
      });
      process.env.SMTP_ENABLED = String(smtpEnabled);
      try {
        const eligible = await post('/sign-in/magic-link', { email });
        assert.equal(eligible.statusCode, 200, eligible.body);
        const unknown = await post('/sign-in/magic-link', { email: 'unknown@example.com' });
        assert.equal(unknown.statusCode, eligible.statusCode);
        assert.deepEqual(unknown.json(), eligible.json());
        await t.waitFor(() => assert.ok(warnings.mock.calls.some(call => call.arguments[0] === 'Authentication email delivery failed.')));
        const messages = warnings.mock.calls.map(call => call.arguments);
        assert.equal(messages.filter(args => args[0] === 'Authentication email delivery failed.').length, 1);
        assert.doesNotMatch(JSON.stringify(messages), /regular\.user|secret-token|Transport failed/);
      } finally {
        process.env.SMTP_ENABLED = 'true';
      }
    });
  }

  await t.test('signInMagicLink without an HTTP request awaits delivery and preserves failure behavior', async (t) => {
    const gate = Promise.withResolvers();
    let started = false;
    let settled = false;
    t.mock.method(mailer, 'send', async () => {
      started = true;
      await gate.promise;
      throw new Error(`Transport failed for ${email} with secret-token`);
    });
    const errors = t.mock.method(logger, 'error', () => {});
    const warnings = t.mock.method(logger, 'warn', () => {});
    const request = auth.api.signInMagicLink({ body: { email }, headers: new Headers() })
      .finally(() => { settled = true; });
    try {
      await t.waitFor(() => assert.ok(started));
      assert.equal(settled, false);
    } finally {
      gate.resolve();
    }
    const result = await request;
    assert.equal(result.status, true);
    assert.equal(warnings.mock.callCount(), 1);
    assert.doesNotMatch(JSON.stringify([...errors.mock.calls, ...warnings.mock.calls].map(call => call.arguments)), /regular\.user|secret-token|Transport failed/);
  });
});
