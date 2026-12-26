import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';

import { formatDisplayId } from '#lib/plot-display-id.js';
import { authenticate, build } from '#test/helper.js';

const regularId = 'dab5dff3-360d-4dbb-98dd-1990dfb5c4c5';
const anotherId = 'aa1fdcf6-a63c-454e-9775-2d6fd116fdb1';

test('member care offers and staff confirmation', async (t) => {
  const app = await build(t);
  const { prisma } = app;

  const staffHeaders = () => authenticate(app, 'admin.user@test.com');
  const memberHeaders = () => authenticate(app, 'regular.user@test.com');
  const otherMemberHeaders = () => authenticate(app, 'another.user@test.com');

  await t.test('enforces authentication, roles, privacy headers, and keeps plot details leak-free', async () => {
    const plot = await prisma.plot.create({ data: { name: 'Privacy Garden', stage: 'active' } });
    const member = await memberHeaders();
    const staff = await staffHeaders();

    for (const req of [
      { url: `/api/plots/${plot.id}/care-offer` },
      { method: 'POST', url: `/api/plots/${plot.id}/care-offers`, payload: { submissionId: crypto.randomUUID() } },
      { method: 'POST', url: `/api/plots/${plot.id}/care-offers/${crypto.randomUUID()}/withdraw` },
      { url: '/api/admin/care-offers' },
      { url: `/api/admin/care-offers/${crypto.randomUUID()}` },
      { method: 'PATCH', url: `/api/admin/care-offers/${crypto.randomUUID()}`, payload: { decision: 'confirm' } },
    ]) {
      const response = await app.inject(req);
      assert.equal(response.statusCode, 401, req.url);
      assert.equal(response.headers['cache-control'], 'private, no-store', req.url);
    }

    for (const req of [
      { url: '/api/admin/care-offers', headers: member },
      { url: `/api/admin/care-offers/${crypto.randomUUID()}`, headers: member },
      { method: 'PATCH', url: `/api/admin/care-offers/${crypto.randomUUID()}`, headers: member, payload: { decision: 'confirm' } },
    ]) {
      const response = await app.inject(req);
      assert.equal(response.statusCode, 403, req.url);
      assert.equal(response.headers['cache-control'], 'private, no-store', req.url);
    }

    const created = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    assert.equal(created.statusCode, 201, created.body);
    assert.equal(created.headers['cache-control'], 'private, no-store');

    const detail = await app.inject({ url: `/api/plots/${plot.id}` });
    assert.equal(detail.statusCode, 200);
    assert.equal(detail.json().careOffers, undefined);
    assert.equal(detail.json().assignedVolunteers.length, 0);
    assert.ok(!detail.body.includes(created.json().offer.id));

    const queue = await app.inject({ url: `/api/admin/care-offers?plotId=${plot.id}`, headers: staff });
    assert.equal(queue.statusCode, 200);
    assert.equal(queue.headers['cache-control'], 'private, no-store');
  });

  await t.test('supports submission, idempotent duplicates, withdrawal, Display ID lookup, and retry protection', async () => {
    const plot = await prisma.plot.create({ data: { name: 'Clement Tree Well', stage: 'potential' } });
    const otherPlot = await prisma.plot.create({ data: { name: 'Second Well', stage: 'active' } });
    const displayId = formatDisplayId(plot.displayNumber);
    const member = await memberHeaders();
    const other = await otherMemberHeaders();
    const staff = await staffHeaders();

    const initial = await app.inject({ url: `/api/plots/${displayId.toLowerCase()}/care-offer`, headers: member });
    assert.equal(initial.statusCode, 200, initial.body);
    assert.deepEqual(initial.json(), {
      plotId: plot.id,
      isAssignedCarer: false,
      canOffer: true,
      offer: null,
    });

    const firstSubmissionId = crypto.randomUUID();
    const first = await app.inject({
      method: 'POST',
      url: `/api/plots/${displayId.toLowerCase()}/care-offers`,
      headers: member,
      payload: { submissionId: firstSubmissionId },
    });
    assert.equal(first.statusCode, 201, first.body);
    assert.equal(first.json().offer.status, 'pending');
    assert.equal(first.json().canOffer, false);
    assert.equal(await prisma.person.count({ where: { userId: regularId } }), 0);

    // Repeating with the same or a new submissionId while pending yields the same single pending offer.
    const sameRetry = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: firstSubmissionId },
    });
    assert.equal(sameRetry.statusCode, 200);
    assert.equal(sameRetry.json().offer.id, first.json().offer.id);

    const concurrent = await Promise.all([0, 1, 2].map(() => app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    })));
    assert.ok(concurrent.every((res) => res.statusCode === 200));
    assert.equal(await prisma.careOffer.count({ where: { plotId: plot.id, userId: regularId, status: 'pending' } }), 1);

    // Cross-garden reuse of the same submissionId by the same member conflicts.
    const wrongPlot = await app.inject({
      method: 'POST',
      url: `/api/plots/${otherPlot.id}/care-offers`,
      headers: member,
      payload: { submissionId: firstSubmissionId },
    });
    assert.equal(wrongPlot.statusCode, 409);
    assert.equal(wrongPlot.json().code, 'SUBMISSION_CONFLICT');

    // Another member using the same submissionId UUID is isolated and succeeds.
    const crossUser = await app.inject({
      method: 'POST',
      url: `/api/plots/${otherPlot.id}/care-offers`,
      headers: other,
      payload: { submissionId: firstSubmissionId },
    });
    assert.equal(crossUser.statusCode, 201, crossUser.body);

    // Another member cannot withdraw regular user's offer.
    const foreignWithdraw = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers/${first.json().offer.id}/withdraw`,
      headers: other,
    });
    assert.equal(foreignWithdraw.statusCode, 404);

    // Member withdraws pending offer; repeat withdrawal is idempotent.
    const withdrawn = await app.inject({
      method: 'POST',
      url: `/api/plots/${displayId}/care-offers/${first.json().offer.id}/withdraw`,
      headers: member,
    });
    assert.equal(withdrawn.statusCode, 200, withdrawn.body);
    assert.equal(withdrawn.json().offer.status, 'withdrawn');
    assert.ok(withdrawn.json().offer.withdrawnAt);
    assert.equal(withdrawn.json().canOffer, true);

    const repeatWithdraw = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers/${first.json().offer.id}/withdraw`,
      headers: member,
    });
    assert.equal(repeatWithdraw.statusCode, 200);
    assert.equal(repeatWithdraw.json().offer.status, 'withdrawn');

    // Retrying the original submissionId after withdrawal does not create a new pending offer.
    const replayAfterWithdraw = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: firstSubmissionId },
    });
    assert.equal(replayAfterWithdraw.statusCode, 200);
    assert.equal(replayAfterWithdraw.json().offer.status, 'withdrawn');
    assert.equal(await prisma.careOffer.count({ where: { plotId: plot.id, userId: regularId, status: 'pending' } }), 0);

    // Intentional re-offer with a fresh submissionId succeeds, then staff declines it.
    const secondSubmissionId = crypto.randomUUID();
    const second = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: secondSubmissionId },
    });
    assert.equal(second.statusCode, 201);
    const secondId = second.json().offer.id;
    assert.notEqual(secondId, first.json().offer.id);

    const declined = await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${secondId}`,
      headers: staff,
      payload: { decision: 'decline' },
    });
    assert.equal(declined.statusCode, 200, declined.body);
    assert.equal(declined.json().status, 'declined');
    assert.ok(declined.json().reviewedAt);
    assert.equal(await prisma.person.count({ where: { userId: regularId } }), 0);

    // Retrying the declined offer's original submissionId does not recreate a pending offer.
    const replayAfterDecline = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: secondSubmissionId },
    });
    assert.equal(replayAfterDecline.statusCode, 200);
    assert.equal(replayAfterDecline.json().offer.status, 'declined');
    assert.equal(replayAfterDecline.json().canOffer, true);

    // Withdrawing an already-declined offer conflicts cleanly.
    const withdrawDeclined = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers/${secondId}/withdraw`,
      headers: member,
    });
    assert.equal(withdrawDeclined.statusCode, 409);
    assert.equal(withdrawDeclined.json().code, 'OFFER_ALREADY_REVIEWED');
  });

  await t.test('confirmation preserves existing carers and ADR 0001 volunteer identities', async () => {
    const plot = await prisma.plot.create({ data: { name: 'Shared Garden', stage: 'active' } });
    const otherPlot = await prisma.plot.create({ data: { name: 'Existing Assignment Plot', stage: 'active' } });
    const existingCarer = await prisma.person.create({
      data: { airtableId: 'recExistingCarer78', firstName: 'Existing', lastName: 'Carer' },
    });
    await prisma.plotAssignedVolunteer.create({ data: { plotId: plot.id, personId: existingCarer.id } });

    // Regular user already has a linked imported Person assigned to another plot.
    const linkedPerson = await prisma.person.create({
      data: { airtableId: 'recLinkedMember78', userId: regularId, firstName: 'Regular', lastName: 'User', email: 'regular.user@test.com' },
    });
    await prisma.plotAssignedVolunteer.create({ data: { plotId: otherPlot.id, personId: linkedPerson.id } });

    // Another user has NO linked Person, and two ambiguous unlinked imported Person records share their email.
    const unlinked1 = await prisma.person.create({
      data: { airtableId: 'recAmbiguous1', firstName: 'Another', lastName: 'User', email: 'another.user@test.com' },
    });
    const unlinked2 = await prisma.person.create({
      data: { airtableId: 'recAmbiguous2', firstName: 'Another', lastName: 'User', email: 'another.user@test.com' },
    });

    const member = await memberHeaders();
    const other = await otherMemberHeaders();
    const staff = await staffHeaders();

    const offer1 = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    const offer2 = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: other,
      payload: { submissionId: crypto.randomUUID() },
    });
    assert.equal(offer1.statusCode, 201);
    assert.equal(offer2.statusCode, 201);

    const confirm1 = await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${offer1.json().offer.id}`,
      headers: staff,
      payload: { decision: 'confirm' },
    });
    assert.equal(confirm1.statusCode, 200, confirm1.body);
    assert.equal(confirm1.json().status, 'confirmed');
    assert.equal(confirm1.json().member.linkedPersonId, linkedPerson.id);

    const confirm2 = await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${offer2.json().offer.id}`,
      headers: staff,
      payload: { decision: 'confirm' },
    });
    assert.equal(confirm2.statusCode, 200, confirm2.body);
    assert.equal(confirm2.json().status, 'confirmed');
    assert.ok(confirm2.json().member.linkedPersonId);
    assert.notEqual(confirm2.json().member.linkedPersonId, unlinked1.id);
    assert.notEqual(confirm2.json().member.linkedPersonId, unlinked2.id);

    // Ambiguous unlinked imported records remain untouched.
    assert.equal((await prisma.person.findUnique({ where: { id: unlinked1.id } })).userId, null);
    assert.equal((await prisma.person.findUnique({ where: { id: unlinked2.id } })).userId, null);
    const createdPerson = await prisma.person.findUnique({ where: { userId: anotherId } });
    assert.equal(createdPerson.airtableId, null);

    // Existing carer and both newly confirmed carers are all assigned; otherPlot assignment preserved.
    const detail = await app.inject({ url: `/api/plots/${plot.id}`, headers: staff });
    assert.deepEqual(
      detail.json().assignedVolunteers.map((v) => v.displayName).sort(),
      ['Another User', 'Existing Carer', 'Regular User']
    );
    assert.ok(await prisma.plotAssignedVolunteer.findUnique({
      where: { plotId_personId: { plotId: otherPlot.id, personId: linkedPerson.id } },
    }));

    // Assigned member sees isAssignedCarer=true and cannot create a new offer.
    const memberStatus = await app.inject({ url: `/api/plots/${plot.id}/care-offer`, headers: member });
    assert.equal(memberStatus.json().isAssignedCarer, true);
    assert.equal(memberStatus.json().canOffer, false);
    const blocked = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().code, 'ALREADY_CARER');

    // If a member is independently assigned while an offer is pending, confirmation is duplicate-safe and withdrawal still works.
    const thirdPlot = await prisma.plot.create({ data: { name: 'Independently Assigned', stage: 'active' } });
    const pendingOffer = await app.inject({
      method: 'POST',
      url: `/api/plots/${thirdPlot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    assert.equal(pendingOffer.statusCode, 201);
    await prisma.plotAssignedVolunteer.create({ data: { plotId: thirdPlot.id, personId: linkedPerson.id } });
    const statusWithPending = await app.inject({ url: `/api/plots/${thirdPlot.id}/care-offer`, headers: member });
    assert.equal(statusWithPending.json().isAssignedCarer, true);
    assert.equal(statusWithPending.json().offer.status, 'pending');
    const confirmAlreadyAssigned = await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${pendingOffer.json().offer.id}`,
      headers: staff,
      payload: { decision: 'confirm' },
    });
    assert.equal(confirmAlreadyAssigned.statusCode, 200, confirmAlreadyAssigned.body);
    assert.equal(confirmAlreadyAssigned.json().status, 'confirmed');
  });

  await t.test('handles concurrent races and rolls back confirmation atomically on assignment failure', async () => {
    const staff = await staffHeaders();
    const member = await memberHeaders();

    // 1. Concurrent submit vs confirm on the same garden never leaves member assigned + pending.
    const plot1 = await prisma.plot.create({ data: { name: 'Race Garden 1', stage: 'active' } });
    const initial = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot1.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    assert.equal(initial.statusCode, 201);
    const [confirmRes, submitRes] = await Promise.all([
      app.inject({
        method: 'PATCH',
        url: `/api/admin/care-offers/${initial.json().offer.id}`,
        headers: staff,
        payload: { decision: 'confirm' },
      }),
      app.inject({
        method: 'POST',
        url: `/api/plots/${plot1.id}/care-offers`,
        headers: member,
        payload: { submissionId: crypto.randomUUID() },
      }),
    ]);
    assert.equal(confirmRes.statusCode, 200, confirmRes.body);
    assert.ok([200, 409].includes(submitRes.statusCode), submitRes.body);
    assert.equal(await prisma.careOffer.count({ where: { plotId: plot1.id, userId: regularId, status: 'pending' } }), 0);

    // 2. Concurrent confirm vs decline: strictly one succeeds.
    const plot2 = await prisma.plot.create({ data: { name: 'Race Garden 2', stage: 'active' } });
    const offer2 = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot2.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    const [r1, r2] = await Promise.all([
      app.inject({ method: 'PATCH', url: `/api/admin/care-offers/${offer2.json().offer.id}`, headers: staff, payload: { decision: 'confirm' } }),
      app.inject({ method: 'PATCH', url: `/api/admin/care-offers/${offer2.json().offer.id}`, headers: staff, payload: { decision: 'decline' } }),
    ]);
    assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);

    // 3. Concurrent confirm vs withdraw: strictly one succeeds, and withdraw leaves no assignment.
    const plot3 = await prisma.plot.create({ data: { name: 'Race Garden 3', stage: 'active' } });
    const offer3 = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot3.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    const [cw1, cw2] = await Promise.all([
      app.inject({ method: 'PATCH', url: `/api/admin/care-offers/${offer3.json().offer.id}`, headers: staff, payload: { decision: 'confirm' } }),
      app.inject({ method: 'POST', url: `/api/plots/${plot3.id}/care-offers/${offer3.json().offer.id}/withdraw`, headers: member }),
    ]);
    assert.deepEqual([cw1.statusCode, cw2.statusCode].sort(), [200, 409]);
    const final3 = await prisma.careOffer.findUnique({ where: { id: offer3.json().offer.id } });
    const assignedCount3 = await prisma.plotAssignedVolunteer.count({ where: { plotId: plot3.id } });
    assert.equal(assignedCount3, final3.status === 'confirmed' ? 1 : 0);

    // 4. Assignment insert failure rolls back the confirmation claim cleanly.
    const plot4 = await prisma.plot.create({ data: { name: 'Rollback Garden', stage: 'active' } });
    const offer4 = await app.inject({
      method: 'POST',
      url: `/api/plots/${plot4.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION fail_test_assignment() RETURNS trigger AS $$
      BEGIN
        IF NEW."plotId" = '${plot4.id}'::uuid THEN
          RAISE EXCEPTION 'simulated assignment failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_test_assignment_trigger
        BEFORE INSERT ON "PlotAssignedVolunteer"
        FOR EACH ROW EXECUTE FUNCTION fail_test_assignment();
    `);
    try {
      const failed = await app.inject({
        method: 'PATCH',
        url: `/api/admin/care-offers/${offer4.json().offer.id}`,
        headers: staff,
        payload: { decision: 'confirm' },
      });
      assert.equal(failed.statusCode, 500);
      const rolledBack = await prisma.careOffer.findUnique({ where: { id: offer4.json().offer.id } });
      assert.equal(rolledBack.status, 'pending');
      assert.equal(rolledBack.reviewedAt, null);
      assert.equal(rolledBack.reviewedById, null);
    } finally {
      await prisma.$executeRawUnsafe(`
        DROP TRIGGER IF EXISTS fail_test_assignment_trigger ON "PlotAssignedVolunteer";
        DROP FUNCTION IF EXISTS fail_test_assignment();
      `);
    }
  });

  await t.test('enforces archived, unrecorded-stage, inactive-user, queue pagination, and single-offer verification', async () => {
    const staff = await staffHeaders();
    const member = await memberHeaders();
    const other = await otherMemberHeaders();

    const archivedPlot = await prisma.plot.create({ data: { name: 'Archived Garden', stage: 'active' } });
    const unrecordedPlot = await prisma.plot.create({ data: { name: 'No Stage Garden', stage: null } });

    const pendingBeforeArchive = await app.inject({
      method: 'POST',
      url: `/api/plots/${archivedPlot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    const pendingForDecline = await app.inject({
      method: 'POST',
      url: `/api/plots/${archivedPlot.id}/care-offers`,
      headers: other,
      payload: { submissionId: crypto.randomUUID() },
    });
    assert.equal(pendingBeforeArchive.statusCode, 201);
    assert.equal(pendingForDecline.statusCode, 201);

    // Archive the garden.
    await prisma.plot.update({ where: { id: archivedPlot.id }, data: { stage: 'archived' } });

    // Unrecorded-stage and archived gardens reject new offers.
    assert.equal((await app.inject({
      method: 'POST',
      url: `/api/plots/${unrecordedPlot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    })).statusCode, 422);

    // Staff cannot confirm pending offer on archived garden, but can inspect and decline it.
    const queueArchived = await app.inject({
      url: `/api/admin/care-offers?plotId=${formatDisplayId(archivedPlot.displayNumber)}`,
      headers: staff,
    });
    assert.equal(queueArchived.statusCode, 200);
    assert.equal(queueArchived.json().length, 2);
    assert.equal(queueArchived.json()[0].canConfirm, false);
    assert.match(queueArchived.json()[0].confirmationBlockReason, /Archived gardens/);

    const blockedConfirm = await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${pendingForDecline.json().offer.id}`,
      headers: staff,
      payload: { decision: 'confirm' },
    });
    assert.equal(blockedConfirm.statusCode, 422);

    const archivedDecline = await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${pendingForDecline.json().offer.id}`,
      headers: staff,
      payload: { decision: 'decline' },
    });
    assert.equal(archivedDecline.statusCode, 200);
    assert.equal(archivedDecline.json().status, 'declined');

    // Member can still withdraw their pending offer on an archived garden, and cannot re-offer afterward.
    const archivedWithdraw = await app.inject({
      method: 'POST',
      url: `/api/plots/${archivedPlot.id}/care-offers/${pendingBeforeArchive.json().offer.id}/withdraw`,
      headers: member,
    });
    assert.equal(archivedWithdraw.statusCode, 200);
    assert.equal(archivedWithdraw.json().canOffer, false);
    assert.equal((await app.inject({
      method: 'POST',
      url: `/api/plots/${archivedPlot.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    })).statusCode, 422);

    // Single-offer GET supports verifying terminal states.
    const verified = await app.inject({
      url: `/api/admin/care-offers/${pendingForDecline.json().offer.id}`,
      headers: staff,
    });
    assert.equal(verified.statusCode, 200);
    assert.equal(verified.json().status, 'declined');
    assert.equal(verified.json().plot.displayId, formatDisplayId(archivedPlot.displayNumber));

    // Unknown plotId filter returns empty list; pagination exposes X-Next-Offset oldest-first.
    assert.deepEqual((await app.inject({ url: '/api/admin/care-offers?plotId=PG-999999', headers: staff })).json(), []);

    const qPlot1 = await prisma.plot.create({ data: { name: 'Queue 1', stage: 'active' } });
    const qPlot2 = await prisma.plot.create({ data: { name: 'Queue 2', stage: 'paused' } });
    const q1 = await app.inject({
      method: 'POST',
      url: `/api/plots/${qPlot1.id}/care-offers`,
      headers: member,
      payload: { submissionId: crypto.randomUUID() },
    });
    const q2 = await app.inject({
      method: 'POST',
      url: `/api/plots/${qPlot2.id}/care-offers`,
      headers: other,
      payload: { submissionId: crypto.randomUUID() },
    });
    assert.equal(q1.statusCode, 201);
    assert.equal(q2.statusCode, 201);

    const page1 = await app.inject({ url: '/api/admin/care-offers?pageSize=1&offset=0', headers: staff });
    assert.equal(page1.statusCode, 200);
    assert.equal(page1.json().length, 1);
    assert.equal(page1.headers['x-next-offset'], '1');
    const page2 = await app.inject({ url: '/api/admin/care-offers?pageSize=1&offset=1', headers: staff });
    assert.equal(page2.statusCode, 200);
    assert.notEqual(page2.json()[0].id, page1.json()[0].id);

    // Inactive member cannot be confirmed, but can be declined.
    await prisma.user.update({ where: { id: anotherId }, data: { banned: true } });
    const inactiveInspect = await app.inject({ url: `/api/admin/care-offers/${q2.json().offer.id}`, headers: staff });
    assert.equal(inactiveInspect.json().canConfirm, false);
    assert.match(inactiveInspect.json().confirmationBlockReason, /no longer active/);
    assert.equal((await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${q2.json().offer.id}`,
      headers: staff,
      payload: { decision: 'confirm' },
    })).statusCode, 422);
    assert.equal((await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${q2.json().offer.id}`,
      headers: staff,
      payload: { decision: 'decline' },
    })).statusCode, 200);

    // Deleting a reviewing staff user preserves historical reviewed rows (ON DELETE SET NULL + CHECK constraint).
    const tempAdmin = await prisma.user.create({
      data: {
        firstName: 'Temp',
        lastName: 'Admin',
        name: 'Temp Admin',
        email: 'temp.admin@test.com',
        emailVerified: true,
        role: 'admin',
      },
    });
    const tempHeaders = await authenticate(app, 'temp.admin@test.com');
    const reviewedByTemp = await app.inject({
      method: 'PATCH',
      url: `/api/admin/care-offers/${q1.json().offer.id}`,
      headers: tempHeaders,
      payload: { decision: 'decline' },
    });
    assert.equal(reviewedByTemp.statusCode, 200);
    await prisma.user.delete({ where: { id: tempAdmin.id } });
    const preserved = await prisma.careOffer.findUnique({ where: { id: q1.json().offer.id } });
    assert.equal(preserved.status, 'declined');
    assert.equal(preserved.reviewedById, null);
    assert.ok(preserved.reviewedAt);
  });
});
