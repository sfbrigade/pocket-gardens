import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { StatusCodes } from 'http-status-codes';

import { authenticate, build, cookieHeaders, mailToken, nodemailerMock, password } from '#test/helper.js';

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
      metadata: { registration: { firstName: 'Megan', lastName: 'Patel' } },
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

    // Assigning the newly linked user as carer on a new plot reuses their imported Person record.
    const adminHeaders = await authenticate(app, 'admin.user@test.com', 'test');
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

    // Admin People API surfaces the linked account status and account details.
    const detail = await app.inject({ url: `/api/people/${imported.id}`, headers: adminHeaders });
    assert.equal(detail.statusCode, 200, detail.body);
    assert.equal(detail.json().hasAccount, true);
    assert.equal(detail.json().hasPendingInvite, false);
    assert.equal(detail.json().account.id, userId);
    assert.equal(detail.json().account.email, 'megan.patel@example.com');
  });

  await t.test('password signup does not link until email verification, then connects without duplicating', async () => {
    const existing = await prisma.person.findUnique({ where: { airtableId: 'recPersonA' } });
    const personCountBefore = await prisma.person.count();

    const signup = await postAuth('/sign-up/email', {
      firstName: 'Alice',
      lastName: 'Smith',
      email: 'ALICE@EXAMPLE.COM',
      password,
    });
    assert.equal(signup.statusCode, 200, signup.body);
    const userId = signup.json().user.id;
    assert.equal(signup.json().user.emailVerified, false);

    // Before verification, unverified signup must not claim the existing Person.
    assert.equal((await prisma.person.findUnique({ where: { id: existing.id } })).userId, null);
    assert.equal(await prisma.person.count(), personCountBefore);

    const token = await mailToken(mail);
    const verified = await Promise.all([
      app.inject(`/api/auth/verify-email?token=${encodeURIComponent(token)}`),
      app.inject(`/api/auth/verify-email?token=${encodeURIComponent(token)}`),
    ]);
    assert.ok(verified.every((r) => r.statusCode === 200), verified.map((r) => r.body).join('\n'));

    assert.equal(await prisma.person.count(), personCountBefore);
    const linked = await prisma.person.findUnique({ where: { id: existing.id } });
    assert.equal(linked.userId, userId);
    assert.equal(linked.phone, '555-111-1111');
  });

  await t.test('pending unverified password account links when proving email ownership via magic link', async () => {
    const existing = await prisma.person.findUnique({ where: { airtableId: 'recPersonB' } });
    const personCountBefore = await prisma.person.count();

    const signup = await postAuth('/sign-up/email', {
      firstName: 'Bob',
      lastName: 'Jones',
      email: existing.email,
      password,
    });
    assert.equal(signup.statusCode, 200, signup.body);
    const userId = signup.json().user.id;
    assert.equal((await prisma.person.findUnique({ where: { id: existing.id } })).userId, null);

    mail.reset();
    assert.equal((await postAuth('/sign-in/magic-link', { email: existing.email })).statusCode, 200);
    const login = await redeemMagicLink(await mailToken(mail));
    assert.equal(login.statusCode, 200, login.body);
    assert.equal(login.json().user.id, userId);
    assert.equal(login.json().user.emailVerified, true);

    assert.equal(await prisma.person.count(), personCountBefore);
    assert.equal((await prisma.person.findUnique({ where: { id: existing.id } })).userId, userId);
  });

  await t.test('person-bound invite links an email-less imported person and backfills email on magic-link signup', async () => {
    const adminHeaders = await authenticate(app, 'admin.user@test.com', 'test');
    const plot = await prisma.plot.findUnique({ where: { airtableId: 'recPlotBeta' } });
    const noEmailPerson = await prisma.person.create({
      data: {
        airtableId: 'recNoEmailVolunteer',
        firstName: 'Alex',
        lastName: 'Jones',
        email: null,
        phone: '(415) 555-0144',
      },
    });
    await prisma.plotAssignedVolunteer.create({ data: { plotId: plot.id, personId: noEmailPerson.id } });
    const personCountBefore = await prisma.person.count();

    const createdInvite = await app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: adminHeaders,
      payload: {
        firstName: 'Alex',
        lastName: 'Jones',
        email: 'alex.jones@example.com',
        personId: noEmailPerson.id,
      },
    });
    assert.equal(createdInvite.statusCode, StatusCodes.CREATED, createdInvite.body);
    const inviteId = createdInvite.json().id;
    assert.equal(createdInvite.json().personId, noEmailPerson.id);

    const detailWhilePending = await app.inject({ url: `/api/people/${noEmailPerson.id}`, headers: adminHeaders });
    assert.equal(detailWhilePending.json().hasAccount, false);
    assert.equal(detailWhilePending.json().hasPendingInvite, true);
    assert.equal(detailWhilePending.json().pendingInvite.id, inviteId);

    const listWhilePending = await app.inject({ url: '/api/people?search=Alex', headers: adminHeaders });
    const listed = listWhilePending.json().find((p) => p.id === noEmailPerson.id);
    assert.equal(listed.hasAccount, false);
    assert.equal(listed.hasPendingInvite, true);

    process.env.VITE_FEATURE_REGISTRATION = 'false';
    mail.reset();
    assert.equal((await postAuth('/sign-in/magic-link', {
      email: 'alex.jones@example.com',
      metadata: { registration: { firstName: 'Alex', lastName: 'Jones', inviteId } },
    })).statusCode, 200);
    const verified = await redeemMagicLink(await mailToken(mail));
    assert.equal(verified.statusCode, 200, verified.body);
    const userId = verified.json().user.id;
    assert.equal(verified.json().user.role, 'user');

    assert.equal(await prisma.person.count(), personCountBefore);
    const linked = await prisma.person.findUnique({ where: { id: noEmailPerson.id } });
    assert.equal(linked.userId, userId);
    assert.equal(linked.email, 'alex.jones@example.com', 'Backfills null Person.email from verified invite');
    assert.equal(linked.phone, '(415) 555-0144');
    assert.ok(await prisma.plotAssignedVolunteer.findUnique({
      where: { plotId_personId: { plotId: plot.id, personId: noEmailPerson.id } },
    }));
  });

  await t.test('person-bound invite with password signup links on verification and preserves existing non-null person email', async () => {
    const adminHeaders = await authenticate(app, 'admin.user@test.com', 'test');
    const existing = await prisma.person.findUnique({ where: { airtableId: 'recPersonAlpha' } });
    const personCountBefore = await prisma.person.count();

    const createdInvite = await app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: adminHeaders,
      payload: {
        firstName: 'Alex',
        lastName: 'Gardener',
        email: 'alex.new.email@example.com',
        personId: existing.id,
      },
    });
    assert.equal(createdInvite.statusCode, StatusCodes.CREATED, createdInvite.body);
    const inviteId = createdInvite.json().id;

    process.env.VITE_FEATURE_REGISTRATION = 'false';
    mail.reset();
    const signup = await postAuth('/sign-up/email', {
      firstName: 'Alex',
      lastName: 'Gardener',
      email: 'alex.new.email@example.com',
      password,
      inviteId,
    });
    assert.equal(signup.statusCode, 200, signup.body);
    const userId = signup.json().user.id;
    assert.equal((await prisma.person.findUnique({ where: { id: existing.id } })).userId, null);

    const verified = await app.inject(`/api/auth/verify-email?token=${encodeURIComponent(await mailToken(mail))}`);
    assert.equal(verified.statusCode, 200, verified.body);

    assert.equal(await prisma.person.count(), personCountBefore);
    const linked = await prisma.person.findUnique({ where: { id: existing.id } });
    assert.equal(linked.userId, userId);
    assert.equal(linked.email, 'alex@example.com', 'Existing non-null Person.email is preserved');
  });

  for (const path of ['magic signup', 'password with email verification', 'password with magic verification']) {
    await t.test(`Staff/Admin access starts after verifying and linking the invited Person via ${path}`, async () => {
      const adminHeaders = await authenticate(app, 'admin.user@test.com', 'test');
      const created = await app.inject().post('/api/people').headers(adminHeaders).payload({
        firstName: 'Alex', phone: '(415) 555-0144', homeZipCode: '94110', participationAreas: 'Mission',
      });
      assert.equal(created.statusCode, StatusCodes.CREATED, created.body);
      const personId = created.json().id;
      const peopleBefore = await prisma.person.count();
      const profile = { firstName: 'Alex', lastName: 'Jones', email: 'alex.access@example.com' };
      const invited = await app.inject().post('/api/invites').headers(adminHeaders).payload({
        ...profile, personId, intendedRole: 'admin',
      });
      assert.equal(invited.statusCode, StatusCodes.CREATED, invited.body);
      const pending = await app.inject().get(`/api/people/${personId}`).headers(adminHeaders);
      assert.equal(pending.json().pendingInvite.intendedRole, 'admin');
      const inviteId = invited.json().id;

      let headers;
      if (path === 'magic signup') {
        const sent = await postAuth('/sign-in/magic-link', {
          email: profile.email, metadata: { registration: { ...profile, inviteId } },
        });
        assert.equal(sent.statusCode, StatusCodes.OK, sent.body);
      } else {
        const signup = await postAuth('/sign-up/email', { ...profile, inviteId, password });
        assert.equal(signup.statusCode, StatusCodes.OK, signup.body);
        assert.equal(signup.json().user.role, 'user');
        const detail = await app.inject().get(`/api/people/${personId}`).headers(adminHeaders);
        assert.equal(detail.json().account, null);

        if (path === 'password with email verification') {
          const verified = await app.inject(`/api/auth/verify-email?token=${encodeURIComponent(await mailToken(mail))}`);
          assert.equal(verified.statusCode, StatusCodes.OK, verified.body);
          headers = await authenticate(app, profile.email, password);
        } else {
          const sent = await postAuth('/sign-in/magic-link', { email: profile.email });
          assert.equal(sent.statusCode, StatusCodes.OK, sent.body);
        }
      }
      if (!headers) {
        const verified = await redeemMagicLink(await mailToken(mail));
        assert.equal(verified.statusCode, StatusCodes.OK, verified.body);
        assert.equal(verified.json().user.role, 'admin');
        headers = cookieHeaders(verified);
      }

      const detail = await app.inject().get(`/api/people/${personId}`).headers(headers);
      assert.equal(detail.statusCode, StatusCodes.OK, detail.body);
      assert.equal(detail.json().account.email, profile.email);
      assert.equal(detail.json().phone, '(415) 555-0144');
      assert.equal(detail.json().homeZipCode, '94110');
      assert.equal(detail.json().participationAreas, 'Mission');
      assert.equal(await prisma.person.count(), peopleBefore);

      if (path === 'magic signup') {
        const demoted = await app.inject().post('/api/auth/admin/set-role')
          .headers({ ...adminHeaders, origin: process.env.BASE_URL })
          .payload({ userId: detail.json().account.id, role: 'user' });
        assert.equal(demoted.statusCode, StatusCodes.OK, demoted.body);
        const sent = await postAuth('/sign-in/magic-link', { email: profile.email });
        assert.equal(sent.statusCode, StatusCodes.OK, sent.body);
        const login = await redeemMagicLink(await mailToken(mail));
        const denied = await app.inject().get('/api/people').headers(cookieHeaders(login));
        assert.equal(denied.statusCode, StatusCodes.FORBIDDEN, denied.body);
      }
    });
  }

  await t.test('completely new self-signup creates a single app-owned Person with null airtableId', async () => {
    const personCountBefore = await prisma.person.count();

    // Magic-link new user
    assert.equal((await postAuth('/sign-in/magic-link', {
      email: 'brand.new.magic@example.com',
      metadata: { registration: { firstName: 'New', lastName: 'Magic' } },
    })).statusCode, 200);
    const magicResponse = await redeemMagicLink(await mailToken(mail));
    assert.equal(magicResponse.statusCode, 200, magicResponse.body);
    const magicPerson = await prisma.person.findUnique({ where: { userId: magicResponse.json().user.id } });
    assert.ok(magicPerson);
    assert.equal(magicPerson.airtableId, null);
    assert.equal(magicPerson.firstName, 'New');
    assert.equal(magicPerson.lastName, 'Magic');
    assert.equal(magicPerson.email, 'brand.new.magic@example.com');

    // Password + email verification new user
    mail.reset();
    const passwordSignup = await postAuth('/sign-up/email', {
      firstName: 'New',
      lastName: 'Password',
      email: 'brand.new.password@example.com',
      password,
    });
    assert.equal(passwordSignup.statusCode, 200, passwordSignup.body);
    assert.equal(await prisma.person.findUnique({ where: { userId: passwordSignup.json().user.id } }), null);
    assert.equal((await app.inject(`/api/auth/verify-email?token=${encodeURIComponent(await mailToken(mail))}`)).statusCode, 200);
    const passwordPerson = await prisma.person.findUnique({ where: { userId: passwordSignup.json().user.id } });
    assert.ok(passwordPerson);
    assert.equal(passwordPerson.airtableId, null);
    assert.equal(passwordPerson.email, 'brand.new.password@example.com');

    assert.equal(await prisma.person.count(), personCountBefore + 2);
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
      metadata: { registration: { firstName: 'Sam', lastName: 'Gardener' } },
    })).statusCode, 200);
    const verified = await redeemMagicLink(await mailToken(mail));
    assert.equal(verified.statusCode, 200, verified.body);
    const userId = verified.json().user.id;

    assert.equal(await prisma.person.count(), personCountBefore, 'Must not create a 3rd Person on ambiguous match');
    assert.equal((await prisma.person.findUnique({ where: { id: first.id } })).userId, null);
    assert.equal((await prisma.person.findUnique({ where: { id: second.id } })).userId, null);
    assert.equal(await prisma.person.findUnique({ where: { userId } }), null);
  });

  await t.test('already-linked person is never overwritten and rejects new or stale person-bound invites', async () => {
    const adminHeaders = await authenticate(app, 'admin.user@test.com', 'test');
    const existingOwner = await prisma.user.findUnique({ where: { email: 'regular.user@test.com' } });
    const person = await prisma.person.findUnique({ where: { airtableId: 'recPersonA' } });

    // Create a person-bound invite BEFORE the person gets linked.
    const inviteResp = await app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: adminHeaders,
      payload: { firstName: 'Alice', lastName: 'Smith', email: 'alice.late@example.com', personId: person.id },
    });
    assert.equal(inviteResp.statusCode, StatusCodes.CREATED);
    const staleInviteId = inviteResp.json().id;

    // Link the person to another account.
    await prisma.person.update({ where: { id: person.id }, data: { userId: existingOwner.id } });

    // Creating a new person-bound invite for an already-linked person returns 409; unknown person returns 404.
    assert.equal((await app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: adminHeaders,
      payload: { firstName: 'Alice', lastName: 'Smith', email: 'alice.another@example.com', personId: person.id },
    })).statusCode, StatusCodes.CONFLICT);
    assert.equal((await app.inject({
      method: 'POST',
      url: '/api/invites',
      headers: adminHeaders,
      payload: { firstName: 'Ghost', lastName: 'User', email: 'ghost@example.com', personId: crypto.randomUUID() },
    })).statusCode, StatusCodes.NOT_FOUND);

    // Previously issued invite is hidden from active invites list, GONE for GET/resend, and rejected during signup.
    const activeInvites = await app.inject({ url: '/api/invites', headers: adminHeaders });
    assert.equal(activeInvites.statusCode, StatusCodes.OK);
    assert.equal(activeInvites.json().some((inv) => inv.id === staleInviteId), false);
    assert.equal((await app.inject(`/api/invites/${staleInviteId}`)).statusCode, StatusCodes.GONE);
    assert.equal((await app.inject({ method: 'PATCH', url: `/api/invites/${staleInviteId}/resend`, headers: adminHeaders })).statusCode, StatusCodes.GONE);
    assert.equal((await postAuth('/sign-up/email', {
      firstName: 'Alice',
      lastName: 'Smith',
      email: 'alice.late@example.com',
      password,
      inviteId: staleInviteId,
    })).statusCode, 400);
    assert.equal((await postAuth('/sign-in/magic-link', {
      email: 'alice.late@example.com',
      metadata: { registration: { firstName: 'Alice', lastName: 'Smith', inviteId: staleInviteId } },
    })).statusCode, 400);

    // Self-signup with the already-linked person's email must not steal or duplicate the person.
    const personCountBefore = await prisma.person.count();
    mail.reset();
    assert.equal((await postAuth('/sign-in/magic-link', {
      email: person.email,
      metadata: { registration: { firstName: 'Alice', lastName: 'Second' } },
    })).statusCode, 200);
    const verified = await redeemMagicLink(await mailToken(mail));
    assert.equal(verified.statusCode, 200, verified.body);
    assert.equal((await prisma.person.findUnique({ where: { id: person.id } })).userId, existingOwner.id);
    assert.equal(await prisma.person.count(), personCountBefore);
    assert.equal(await prisma.person.findUnique({ where: { userId: verified.json().user.id } }), null);
  });

  await t.test('rolled-back magic-link registration does not link or create a person', async () => {
    const existing = await prisma.person.findUnique({ where: { airtableId: 'recPersonA' } });
    const personCountBefore = await prisma.person.count();

    assert.equal((await postAuth('/sign-in/magic-link', {
      email: existing.email,
      metadata: { registration: { firstName: 'Alice', lastName: 'Smith' } },
    })).statusCode, 200);
    const token = await mailToken(mail);

    const { adapter } = await app.auth.$context;
    const transaction = adapter.transaction.bind(adapter);
    const failing = t.mock.method(adapter, 'transaction', (fn) => transaction(async (tx) => {
      const create = tx.create.bind(tx);
      tx.create = (input) => input.model === 'session' ? null : create(input);
      return fn(tx);
    }));
    try {
      const failed = await redeemMagicLink(token);
      assert.equal(failed.statusCode, 302);
      assert.equal((await prisma.person.findUnique({ where: { id: existing.id } })).userId, null);
      assert.equal(await prisma.person.count(), personCountBefore);
    } finally {
      failing.mock.restore();
    }
  });
});
