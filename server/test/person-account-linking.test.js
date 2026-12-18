import assert from 'node:assert/strict';
import { test } from 'node:test';

import { authenticate, build, mailToken, nodemailerMock } from '#test/helper.js';

test('verified accounts connect to existing people without creating duplicates', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  const mail = nodemailerMock.mock;
  const postAuth = (path, payload) => app.inject().post(`/api/auth${path}`)
    .headers({ origin: process.env.BASE_URL }).payload(payload);
  const redeemMagicLink = (token) => app.inject({
    url: `/api/auth/magic-link/verify?token=${token}`,
    headers: { accept: 'application/json' },
  });

  await t.test('existing imported person with mixed-case email links on magic-link signup and reuses record as carer', async () => {
    const zip = await prisma.zipCode.create({ data: { airtableId: 'recZipLink', code: '94110' } });
    const plot = await prisma.plot.findUnique({ where: { airtableId: 'recPlotAlpha' } });
    const imported = await prisma.person.create({
      data: {
        airtableId: 'recImportedMixedCase',
        firstName: 'Megan',
        lastName: 'Patel',
        email: 'Megan.Patel@Example.COM',
        phone: '(415) 555-0199',
        homeZipId: zip.id,
      },
    });
    await prisma.plotAssignedVolunteer.create({ data: { plotId: plot.id, personId: imported.id } });
    const visit = await prisma.maintenanceRecord.create({
      data: { airtableId: 'recVisitLink1', plotId: plot.id, volunteerId: imported.id, activity: ['Watering'] },
    });
    const personCountBefore = await prisma.person.count();

    const sent = await postAuth('/sign-in/magic-link', {
      email: 'megan.patel@example.com',
      name: 'Megan Patel',
    });
    assert.equal(sent.statusCode, 200, sent.body);
    assert.equal((await prisma.person.findUnique({ where: { id: imported.id } })).userId, null);

    const verified = await redeemMagicLink(await mailToken(mail));
    assert.equal(verified.statusCode, 200, verified.body);
    const userId = verified.json().user.id;

    assert.equal(await prisma.person.count(), personCountBefore, 'Must not create a duplicate Person');
    const linked = await prisma.person.findUnique({ where: { id: imported.id } });
    assert.equal(linked.userId, userId);
    assert.equal(linked.airtableId, 'recImportedMixedCase');
    assert.equal(linked.phone, '(415) 555-0199');
    assert.equal(linked.homeZipId, zip.id);
    assert.ok(await prisma.plotAssignedVolunteer.findUnique({
      where: { plotId_personId: { plotId: plot.id, personId: imported.id } },
    }));
    assert.equal((await prisma.maintenanceRecord.findUnique({ where: { id: visit.id } })).volunteerId, imported.id);

    const adminHeaders = await authenticate(app, 'admin.user@test.com');
    const createdPlot = await app.inject({
      method: 'POST',
      url: '/api/plots',
      headers: adminHeaders,
      payload: {
        Latitude: 37.77,
        Longitude: -122.43,
        'Location Description': 'Corner bed',
        carerUserIds: [userId],
      },
    });
    assert.equal(createdPlot.statusCode, 201, createdPlot.body);
    assert.equal(await prisma.person.count(), personCountBefore);
    assert.deepEqual(createdPlot.json().assignedVolunteers, [{ id: imported.id, displayName: 'Megan Patel' }]);

    const detail = await app.inject({ url: `/api/people/${imported.id}`, headers: adminHeaders });
    assert.equal(detail.statusCode, 200, detail.body);
    assert.equal(detail.json().hasAccount, true);
    assert.equal(detail.json().account.id, userId);
    assert.equal(detail.json().account.email, 'megan.patel@example.com');
  });

  await t.test('pending unverified account links when proving email ownership via magic link', async () => {
    const existing = await prisma.person.findUnique({ where: { airtableId: 'recPersonB' } });
    const personCountBefore = await prisma.person.count();

    const { user } = await app.auth.api.createUser({
      body: {
        name: 'Bob Jones',
        email: existing.email,
        data: { firstName: 'Bob', lastName: 'Jones', emailVerified: false },
      },
    });
    assert.equal((await prisma.person.findUnique({ where: { id: existing.id } })).userId, null);

    assert.equal((await postAuth('/sign-in/magic-link', { email: existing.email })).statusCode, 200);
    const login = await redeemMagicLink(await mailToken(mail));
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(login.json().user.id, user.id);
    assert.equal(login.json().user.emailVerified, true);

    assert.equal(await prisma.person.count(), personCountBefore);
    assert.equal((await prisma.person.findUnique({ where: { id: existing.id } })).userId, user.id);
  });

  await t.test('a failed Person write retries on the next login without duplicating the account', async () => {
    const email = 'retry@example.com';
    await prisma.$executeRaw`ALTER TABLE "Person" ADD CONSTRAINT fail_link CHECK (email <> 'retry@example.com')`;
    assert.equal((await postAuth('/sign-in/magic-link', { email, name: 'Retry Me' })).statusCode, 200);
    const first = await redeemMagicLink(await mailToken(mail));
    assert.equal(first.statusCode, 200, first.body);
    const { user } = first.json();
    assert.equal(Object.hasOwn(user, 'personLinkPending'), false);
    assert.equal(await prisma.person.count({ where: { userId: user.id } }), 0);

    await prisma.$executeRaw`ALTER TABLE "Person" DROP CONSTRAINT fail_link`;
    assert.equal((await postAuth('/sign-in/magic-link', { email })).statusCode, 200);
    const retry = await redeemMagicLink(await mailToken(mail));
    assert.equal(retry.statusCode, 200, retry.body);
    assert.equal(retry.json().user.id, user.id);
    assert.equal(await prisma.person.count({ where: { userId: user.id, email } }), 1);
  });

  await t.test('a banned pending account can only claim a Person after a successful sign-in', async () => {
    const email = 'bob@example.com';
    const user = await prisma.user.create({ data: { email, firstName: 'Bob', lastName: 'Jones', banned: true } });
    assert.equal((await postAuth('/sign-in/magic-link', { email })).statusCode, 200);
    assert.equal((await redeemMagicLink(await mailToken(mail))).statusCode, 403);
    assert.equal(await prisma.person.findUnique({ where: { userId: user.id } }), null);
    await prisma.user.update({ where: { id: user.id }, data: { banned: false } });
    assert.equal((await postAuth('/sign-in/magic-link', { email })).statusCode, 200);
    assert.equal((await redeemMagicLink(await mailToken(mail))).statusCode, 200);
    assert.equal((await prisma.person.findUniqueOrThrow({ where: { userId: user.id } })).airtableId, 'recPersonB');
  });

  await t.test('completely new self-signup creates a single app-owned Person with null airtableId', async () => {
    const personCountBefore = await prisma.person.count();

    assert.equal((await postAuth('/sign-in/magic-link', {
      email: 'brand.new.magic@example.com',
      name: 'New Magic',
    })).statusCode, 200);
    const magicResponse = await redeemMagicLink(await mailToken(mail));
    assert.equal(magicResponse.statusCode, 200, magicResponse.body);
    const magicPerson = await prisma.person.findUnique({ where: { userId: magicResponse.json().user.id } });
    assert.ok(magicPerson);
    assert.equal(magicPerson.airtableId, null);
    assert.equal(magicPerson.firstName, 'New');
    assert.equal(magicPerson.lastName, 'Magic');
    assert.equal(magicPerson.email, 'brand.new.magic@example.com');
    assert.equal(await prisma.person.count(), personCountBefore + 1);
  });

  await t.test('ambiguous duplicate-email people are not silently linked and no third duplicate is created', async () => {
    const first = await prisma.person.create({
      data: { airtableId: 'recDup1', firstName: 'Sam', lastName: 'One', email: 'duplicate@example.com' },
    });
    const second = await prisma.person.create({
      data: { airtableId: 'recDup2', firstName: 'Sam', lastName: 'Two', email: 'DUPLICATE@example.com' },
    });
    const personCountBefore = await prisma.person.count();

    assert.equal((await postAuth('/sign-in/magic-link', {
      email: 'duplicate@example.com',
      name: 'Sam Gardener',
    })).statusCode, 200);
    const verified = await redeemMagicLink(await mailToken(mail));
    assert.equal(verified.statusCode, 200, verified.body);
    const userId = verified.json().user.id;

    assert.equal(await prisma.person.count(), personCountBefore, 'Must not create a 3rd Person on ambiguous match');
    assert.equal((await prisma.person.findUnique({ where: { id: first.id } })).userId, null);
    assert.equal((await prisma.person.findUnique({ where: { id: second.id } })).userId, null);
    assert.equal(await prisma.person.findUnique({ where: { userId } }), null);

    await prisma.person.delete({ where: { id: second.id } });
    assert.equal((await postAuth('/sign-in/magic-link', { email: first.email })).statusCode, 200);
    assert.equal((await redeemMagicLink(await mailToken(mail))).statusCode, 200);
    assert.equal(await prisma.person.findUnique({ where: { userId } }), null, 'Ambiguous matches stay reserved for manual review');
  });

  await t.test('already-linked person is never overwritten or duplicated on self-signup', async () => {
    const existingOwner = await prisma.user.findUnique({ where: { email: 'regular.user@test.com' } });
    const person = await prisma.person.findUnique({ where: { airtableId: 'recPersonA' } });
    await prisma.person.update({ where: { id: person.id }, data: { userId: existingOwner.id } });

    const personCountBefore = await prisma.person.count();
    assert.equal((await postAuth('/sign-in/magic-link', {
      email: person.email,
      name: 'Alice Second',
    })).statusCode, 200);
    const verified = await redeemMagicLink(await mailToken(mail));
    assert.equal(verified.statusCode, 200, verified.body);
    assert.equal((await prisma.person.findUnique({ where: { id: person.id } })).userId, existingOwner.id);
    assert.equal(await prisma.person.count(), personCountBefore);
    assert.equal(await prisma.person.findUnique({ where: { userId: verified.json().user.id } }), null);
  });
});
