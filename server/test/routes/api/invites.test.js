import { test } from 'node:test';
import * as assert from 'node:assert';
import { StatusCodes } from 'http-status-codes';

import { authenticate, build, nodemailerMock } from '#test/helper.js';

test('/api/invites', async (t) => {
  const app = await build(t);
  let adminHeaders;
  t.beforeEach(async () => { adminHeaders = await authenticate(app, 'admin.user@test.com', 'test'); });
  const { prisma } = app;

  await t.test('GET /', async (t) => {
    await t.test('returns a list of Invites', async (t) => {
      const response = await app.inject().get('/api/invites').headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.body);
      assert.ok(Array.isArray(data));
      assert.deepStrictEqual(data.length, 2);
    });
  });

  await t.test('POST /', async (t) => {
    await t.test('creates a new Invite', async (t) => {
      const response = await app.inject().post('/api/invites').payload({
        firstName: 'John',
        lastName: 'Doe',
        email: 'john.doe@test.com',
        message: 'Welcome!',
      }).headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.CREATED);

      let data = JSON.parse(response.body);
      assert.deepStrictEqual(data.firstName, 'John');
      assert.deepStrictEqual(data.lastName, 'Doe');
      assert.deepStrictEqual(data.email, 'john.doe@test.com');
      assert.deepStrictEqual(data.message, 'Welcome!');
      assert.equal(data.intendedRole, 'user');

      data = await prisma.invite.findUnique({ where: { id: data.id } });
      assert.deepStrictEqual(data.firstName, 'John');
      assert.deepStrictEqual(data.lastName, 'Doe');
      assert.deepStrictEqual(data.email, 'john.doe@test.com');
      assert.deepStrictEqual(data.message, 'Welcome!');

      const sentMail = nodemailerMock.mock.getSentMail();
      assert.deepStrictEqual(sentMail.length, 1);
      const [mail] = sentMail;
      assert.deepStrictEqual(mail.to, 'John Doe <john.doe@test.com>');
      assert.ok(mail.html.includes('Welcome!'));
      assert.ok(mail.html.includes(data.id));
      assert.ok(mail.text.includes('Welcome!'));
      assert.ok(mail.text.includes(data.id));
    });
  });

  await t.test('rejects invalid roles and requires a Person for Staff/Admin access', async () => {
    for (const intendedRole of ['invalid', 'admin']) {
      const rejected = await app.inject().post('/api/invites').headers(adminHeaders).payload({
        firstName: 'Alex',
        email: 'alex@example.com',
        intendedRole,
      });
      assert.equal(rejected.statusCode, StatusCodes.UNPROCESSABLE_ENTITY, rejected.body);
      assert.ok(rejected.json().errors.some(error => error.path === 'intendedRole'));
    }
    assert.equal(nodemailerMock.mock.getSentMail().length, 0);
  });

  await t.test('a failed email leaves the saved Person available for another invitation', async () => {
    const saved = await app.inject().post('/api/people').headers(adminHeaders).payload({
      firstName: 'Q',
      phone: '415-555-0140',
    });
    assert.equal(saved.statusCode, StatusCodes.CREATED, saved.body);
    const personId = saved.json().id;
    const send = () => app.inject().post('/api/invites').headers(adminHeaders).payload({
      firstName: 'Q',
      email: 'invite-retry@example.com',
      personId,
      intendedRole: 'admin',
    });

    nodemailerMock.mock.setShouldFail(true);
    const failed = await send();
    nodemailerMock.mock.setShouldFail(false);
    assert.equal(failed.statusCode, StatusCodes.SERVICE_UNAVAILABLE, failed.body);

    const person = await app.inject().get(`/api/people/${personId}`).headers(adminHeaders);
    assert.equal(person.json().pendingInvite, null);
    const list = await app.inject().get('/api/invites').headers(adminHeaders);
    assert.ok(list.json().every(invite => invite.personId !== personId));

    const retried = await send();
    assert.equal(retried.statusCode, StatusCodes.CREATED, retried.body);
    assert.equal(retried.json().intendedRole, 'admin');
    assert.equal(nodemailerMock.mock.getSentMail().at(-1).to, 'Q <invite-retry@example.com>');
    const publicInvite = await app.inject().get(`/api/invites/${retried.json().id}`);
    assert.equal(publicInvite.statusCode, StatusCodes.OK, publicInvite.body);
    assert.equal(Object.hasOwn(publicInvite.json(), 'intendedRole'), false);
  });

  await t.test('GET /:id', async (t) => {
    await t.test('returns a valid Invite', async (t) => {
      const response = await app.inject().get('/api/invites/7d7c61a6-55ac-4bad-8c8c-5d3aaaa1c5de');
      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const data = JSON.parse(response.body);
      assert.deepStrictEqual(data.id, '7d7c61a6-55ac-4bad-8c8c-5d3aaaa1c5de');
      assert.deepStrictEqual(data.firstName, 'Invited');
      assert.deepStrictEqual(data.lastName, 'User 2');
      assert.deepStrictEqual(data.email, 'invited.user.2@test.com');
      assert.deepStrictEqual(data.message, 'This is an invitation to Invited User 2.');
    });

    await t.test('returns forbidden for accepted/revoked invite', async (t) => {
      let response = await app.inject().get('/api/invites/e28fddba-8e9b-41c9-924a-c5f1f4a2f8f6');
      assert.deepStrictEqual(response.statusCode, StatusCodes.GONE);

      response = await app.inject().get('/api/invites/157d4be5-fd7d-4d08-b74e-2d3584062c8a');
      assert.deepStrictEqual(response.statusCode, StatusCodes.GONE);
    });
  });

  await t.test('PATCH /:id/resend', async (t) => {
    await t.test('resends an Invite', async (t) => {
      const response = await app.inject().patch('/api/invites/7d7c61a6-55ac-4bad-8c8c-5d3aaaa1c5de/resend').headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      const sentMail = nodemailerMock.mock.getSentMail();
      assert.deepStrictEqual(sentMail.length, 1);
    });

    await t.test('returns gone for accepted/revoked invite', async (t) => {
      let response = await app.inject().patch('/api/invites/e28fddba-8e9b-41c9-924a-c5f1f4a2f8f6/resend').headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.GONE);

      response = await app.inject().patch('/api/invites/157d4be5-fd7d-4d08-b74e-2d3584062c8a/resend').headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.GONE);
    });
  });

  await t.test('DELETE /:id', async (t) => {
    await t.test('revokes an Invite', async (t) => {
      const response = await app.inject().delete('/api/invites/7d7c61a6-55ac-4bad-8c8c-5d3aaaa1c5de').headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.OK);

      let data = JSON.parse(response.body);
      assert.ok(data.revokedAt);
      assert.deepStrictEqual(data.revokedById, '555740af-17e9-48a3-93b8-d5236dfd2c29');

      data = await prisma.invite.findUnique({ where: { id: '7d7c61a6-55ac-4bad-8c8c-5d3aaaa1c5de' } });
      assert.ok(data.revokedAt);
      assert.deepStrictEqual(data.revokedById, '555740af-17e9-48a3-93b8-d5236dfd2c29');
    });

    await t.test('only one concurrent revoke can change a pending invitation', async () => {
      const url = '/api/invites/7d7c61a6-55ac-4bad-8c8c-5d3aaaa1c5de';
      const results = await Promise.all([
        app.inject().delete(url).headers(adminHeaders),
        app.inject().delete(url).headers(adminHeaders),
      ]);
      assert.deepEqual(results.map(response => response.statusCode).sort(), [StatusCodes.OK, StatusCodes.GONE]);
    });

    await t.test('returns gone for already accepted/revoked invite', async (t) => {
      let response = await app.inject().delete('/api/invites/e28fddba-8e9b-41c9-924a-c5f1f4a2f8f6').headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.GONE);

      response = await app.inject().delete('/api/invites/157d4be5-fd7d-4d08-b74e-2d3584062c8a').headers(adminHeaders);
      assert.deepStrictEqual(response.statusCode, StatusCodes.GONE);
    });
  });
});
