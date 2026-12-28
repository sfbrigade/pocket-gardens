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

  let staff, member, other;
  t.beforeEach(async () => {
    staff = await authenticate(app, 'admin.user@test.com');
    member = await authenticate(app, 'regular.user@test.com');
    other = await authenticate(app, 'another.user@test.com');
  });

  function submit (plotId, headers = member, submissionId = crypto.randomUUID(), previousOfferId = null) {
    return app.inject({ method: 'POST', url: `/api/plots/${plotId}/care-offers`, headers, payload: { submissionId, previousOfferId } });
  }

  function review (offerId, decision, headers = staff) {
    return app.inject({ method: 'PATCH', url: `/api/admin/care-offers/${offerId}`, headers, payload: { decision } });
  }

  function withdraw (plotId, offerId, headers = member) {
    return app.inject({ method: 'POST', url: `/api/plots/${plotId}/care-offers/${offerId}/withdraw`, headers });
  }

  await t.test('enforces authentication, roles, privacy headers, and keeps plot details leak-free', async () => {
    const plot = await prisma.plot.create({ data: { name: 'Privacy Garden', stage: 'active' } });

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

    const created = await submit(plot.id);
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
    const invalid = await app.inject({ url: '/api/admin/care-offers?offset=-1', headers: staff });
    assert.equal(invalid.statusCode, 422);
    assert.equal(invalid.headers['cache-control'], 'private, no-store');
  });

  await t.test('supports submission, idempotent duplicates, withdrawal, Display ID lookup, and retry protection', async () => {
    const plot = await prisma.plot.create({ data: { name: 'Clement Tree Well', stage: 'potential' } });
    const otherPlot = await prisma.plot.create({ data: { name: 'Second Well', stage: 'active' } });
    const displayId = formatDisplayId(plot.displayNumber);

    const initial = await app.inject({ url: `/api/plots/${displayId.toLowerCase()}/care-offer`, headers: member });
    assert.equal(initial.statusCode, 200, initial.body);
    assert.deepEqual(initial.json(), {
      plotId: plot.id,
      isAssignedCarer: false,
      assignedPersonId: null,
      canOffer: true,
      offer: null,
    });

    const attempts = [crypto.randomUUID(), crypto.randomUUID()];
    const concurrent = await Promise.all(attempts.map(id => submit(displayId.toLowerCase(), member, id)));
    assert.deepEqual(concurrent.map(res => res.statusCode).sort(), [200, 201]);
    const first = concurrent.find(res => res.statusCode === 201);
    for (const response of concurrent) assert.deepEqual(response.json(), first.json());
    assert.equal(first.json().offer.status, 'pending');
    assert.equal(first.json().canOffer, false);
    assert.equal(await prisma.person.count({ where: { userId: regularId } }), 0);
    assert.equal(await prisma.careOffer.count({ where: { plotId: plot.id, userId: regularId } }), 1);
    const winningId = attempts[concurrent.indexOf(first)];

    const wrongPlot = await submit(otherPlot.id, member, winningId);
    assert.equal(wrongPlot.statusCode, 409);
    assert.equal(wrongPlot.json().code, 'SUBMISSION_CONFLICT');

    const crossUser = await submit(otherPlot.id, other, winningId);
    assert.equal(crossUser.statusCode, 201, crossUser.body);

    const foreignStatus = await app.inject({ url: `/api/plots/${plot.id}/care-offer`, headers: other });
    assert.equal(foreignStatus.statusCode, 200);
    assert.equal(foreignStatus.json().offer, null);
    const foreignWithdraw = await withdraw(plot.id, first.json().offer.id, other);
    assert.equal(foreignWithdraw.statusCode, 404);

    const withdrawn = await withdraw(displayId, first.json().offer.id);
    assert.equal(withdrawn.statusCode, 200, withdrawn.body);
    assert.equal(withdrawn.json().offer.status, 'withdrawn');
    assert.ok(withdrawn.json().offer.withdrawnAt);
    assert.equal(withdrawn.json().canOffer, true);

    const repeatWithdraw = await withdraw(plot.id, first.json().offer.id);
    assert.equal(repeatWithdraw.statusCode, 200);
    assert.equal(repeatWithdraw.json().offer.status, 'withdrawn');

    for (const id of attempts) {
      const replay = await submit(plot.id, member, id);
      assert.equal(replay.statusCode, 200);
      assert.deepEqual(replay.json(), withdrawn.json());
    }

    const secondSubmissionId = crypto.randomUUID();
    const second = await submit(plot.id, member, secondSubmissionId, first.json().offer.id.toUpperCase());
    assert.equal(second.statusCode, 201);
    const secondId = second.json().offer.id;
    assert.notEqual(secondId, first.json().offer.id);

    const declined = await review(secondId, 'decline');
    assert.equal(declined.statusCode, 200, declined.body);
    assert.equal(declined.json().status, 'declined');
    assert.ok(declined.json().reviewedAt);
    assert.equal(await prisma.person.count({ where: { userId: regularId } }), 0);

    // Supplying the latest offer rules out a no-op caused only by stale previousOfferId.
    const replayAfterDecline = await submit(plot.id, member, secondSubmissionId, secondId);
    assert.equal(replayAfterDecline.statusCode, 200);
    assert.equal(replayAfterDecline.json().offer.status, 'declined');
    assert.equal(replayAfterDecline.json().canOffer, true);

    const withdrawDeclined = await withdraw(plot.id, secondId);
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

    const linkedPerson = await prisma.person.create({
      data: { airtableId: 'recLinkedMember78', userId: regularId, firstName: 'Regular', lastName: 'User', email: 'regular.user@test.com' },
    });
    await prisma.plotAssignedVolunteer.create({ data: { plotId: otherPlot.id, personId: linkedPerson.id } });

    const unlinked1 = await prisma.person.create({
      data: { airtableId: 'recAmbiguous1', firstName: 'Another', lastName: 'User', email: 'another.user@test.com' },
    });
    const unlinked2 = await prisma.person.create({
      data: { airtableId: 'recAmbiguous2', firstName: 'Another', lastName: 'User', email: 'another.user@test.com' },
    });

    const offer1 = await submit(plot.id);
    const offer2 = await submit(plot.id, other);
    assert.equal(offer1.statusCode, 201);
    assert.equal(offer2.statusCode, 201);

    const confirm1 = await review(offer1.json().offer.id, 'confirm');
    assert.equal(confirm1.statusCode, 200, confirm1.body);
    assert.equal(confirm1.json().status, 'confirmed');
    assert.equal(confirm1.json().member.linkedPersonId, linkedPerson.id);

    const confirm2 = await review(offer2.json().offer.id, 'confirm');
    assert.equal(confirm2.statusCode, 200, confirm2.body);
    assert.equal(confirm2.json().status, 'confirmed');
    assert.ok(confirm2.json().member.linkedPersonId);
    assert.notEqual(confirm2.json().member.linkedPersonId, unlinked1.id);
    assert.notEqual(confirm2.json().member.linkedPersonId, unlinked2.id);

    assert.equal((await prisma.person.findUnique({ where: { id: unlinked1.id } })).userId, null);
    assert.equal((await prisma.person.findUnique({ where: { id: unlinked2.id } })).userId, null);
    const createdPerson = await prisma.person.findUnique({ where: { userId: anotherId } });
    assert.equal(createdPerson.airtableId, null);

    const detail = await app.inject({ url: `/api/plots/${plot.id}`, headers: staff });
    assert.deepEqual(
      detail.json().assignedVolunteers.map((v) => v.displayName).sort(),
      ['Another User', 'Existing Carer', 'Regular User']
    );
    assert.ok(await prisma.plotAssignedVolunteer.findUnique({
      where: { plotId_personId: { plotId: otherPlot.id, personId: linkedPerson.id } },
    }));

    const memberStatus = await app.inject({ url: `/api/plots/${plot.id}/care-offer`, headers: member });
    assert.equal(memberStatus.json().isAssignedCarer, true);
    assert.equal(memberStatus.json().assignedPersonId, linkedPerson.id);
    assert.equal(memberStatus.json().canOffer, false);
    const blocked = await submit(plot.id);
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().code, 'ALREADY_CARER');

    const thirdPlot = await prisma.plot.create({ data: { name: 'Independently Assigned', stage: 'active' } });
    const pendingOffer = await submit(thirdPlot.id);
    assert.equal(pendingOffer.statusCode, 201);
    await prisma.plotAssignedVolunteer.create({ data: { plotId: thirdPlot.id, personId: linkedPerson.id } });
    const statusWithPending = await app.inject({ url: `/api/plots/${thirdPlot.id}/care-offer`, headers: member });
    assert.equal(statusWithPending.json().isAssignedCarer, true);
    assert.equal(statusWithPending.json().offer.status, 'pending');
    const confirmAlreadyAssigned = await review(pendingOffer.json().offer.id, 'confirm');
    assert.equal(confirmAlreadyAssigned.statusCode, 200, confirmAlreadyAssigned.body);
    assert.equal(confirmAlreadyAssigned.json().status, 'confirmed');
  });

  await t.test('handles concurrent races and rolls back confirmation atomically on assignment failure', async () => {
    const plot1 = await prisma.plot.create({ data: { name: 'Race Garden 1', stage: 'active' } });
    const initial = await submit(plot1.id);
    assert.equal(initial.statusCode, 201);
    const [confirmRes, submitRes] = await Promise.all([
      review(initial.json().offer.id, 'confirm'),
      submit(plot1.id),
    ]);
    assert.equal(confirmRes.statusCode, 200, confirmRes.body);
    assert.ok([200, 409].includes(submitRes.statusCode), submitRes.body);
    assert.equal(await prisma.plotAssignedVolunteer.count({ where: { plotId: plot1.id } }), 1);
    assert.equal(await prisma.careOffer.count({ where: { plotId: plot1.id, userId: regularId, status: 'pending' } }), 0);

    const plot2 = await prisma.plot.create({ data: { name: 'Race Garden 2', stage: 'active' } });
    const offer2 = await submit(plot2.id);
    const [r1, r2] = await Promise.all([
      review(offer2.json().offer.id, 'confirm'),
      review(offer2.json().offer.id, 'decline'),
    ]);
    assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);
    assert.equal(await prisma.plotAssignedVolunteer.count({ where: { plotId: plot2.id } }), r1.statusCode === 200 ? 1 : 0);

    const plot3 = await prisma.plot.create({ data: { name: 'Race Garden 3', stage: 'active' } });
    const offer3 = await submit(plot3.id);
    const [cw1, cw2] = await Promise.all([
      review(offer3.json().offer.id, 'confirm'),
      withdraw(plot3.id, offer3.json().offer.id),
    ]);
    assert.deepEqual([cw1.statusCode, cw2.statusCode].sort(), [200, 409]);
    const final3 = await prisma.careOffer.findUnique({ where: { id: offer3.json().offer.id } });
    const assignedCount3 = await prisma.plotAssignedVolunteer.count({ where: { plotId: plot3.id } });
    assert.equal(final3.status, cw1.statusCode === 200 ? 'confirmed' : 'withdrawn');
    assert.equal(assignedCount3, cw1.statusCode === 200 ? 1 : 0);

    const plot4 = await prisma.plot.create({ data: { name: 'Rollback Garden', stage: 'active' } });
    const offer4 = await submit(plot4.id, other);
    // Fail only new assignments, after the offer and new Person have been written.
    await prisma.$executeRaw`ALTER TABLE "PlotAssignedVolunteer" ADD CONSTRAINT fail_assignment CHECK (false) NOT VALID`;
    try {
      const failed = await review(offer4.json().offer.id, 'confirm');
      assert.equal(failed.statusCode, 500);
      const rolledBack = await prisma.careOffer.findUnique({ where: { id: offer4.json().offer.id } });
      assert.equal(rolledBack.status, 'pending');
      assert.equal(rolledBack.reviewedAt, null);
      assert.equal(rolledBack.reviewedById, null);
      assert.equal(await prisma.person.count({ where: { userId: anotherId } }), 0);
    } finally {
      await prisma.$executeRaw`ALTER TABLE "PlotAssignedVolunteer" DROP CONSTRAINT fail_assignment`;
    }
  });

  await t.test('enforces archived, unrecorded-stage, inactive-user, queue pagination, and single-offer verification', async () => {
    const archivedPlot = await prisma.plot.create({ data: { name: 'Archived Garden', stage: 'active' } });
    const unrecordedPlot = await prisma.plot.create({ data: { name: 'No Stage Garden', stage: null } });

    const originalId = crypto.randomUUID();
    const pendingBeforeArchive = await submit(archivedPlot.id, member, originalId);
    const pendingForDecline = await submit(archivedPlot.id, other);
    assert.equal(pendingBeforeArchive.statusCode, 201);
    assert.equal(pendingForDecline.statusCode, 201);

    await prisma.plot.update({ where: { id: archivedPlot.id }, data: { stage: 'archived' } });

    assert.equal((await submit(unrecordedPlot.id)).statusCode, 422);

    const queueArchived = await app.inject({
      url: `/api/admin/care-offers?plotId=${formatDisplayId(archivedPlot.displayNumber)}`,
      headers: staff,
    });
    assert.equal(queueArchived.statusCode, 200);
    assert.equal(queueArchived.json().length, 2);
    assert.equal(queueArchived.json()[0].canConfirm, false);
    assert.match(queueArchived.json()[0].confirmationBlockReason, /Archived gardens/);

    const blockedConfirm = await review(pendingForDecline.json().offer.id, 'confirm');
    assert.equal(blockedConfirm.statusCode, 422);

    const archivedDecline = await review(pendingForDecline.json().offer.id, 'decline');
    assert.equal(archivedDecline.statusCode, 200);
    assert.equal(archivedDecline.json().status, 'declined');

    const archivedWithdraw = await withdraw(archivedPlot.id, pendingBeforeArchive.json().offer.id);
    assert.equal(archivedWithdraw.statusCode, 200);
    assert.equal(archivedWithdraw.json().canOffer, false);
    assert.equal((await submit(archivedPlot.id)).statusCode, 422);
    const replay = await submit(archivedPlot.id, member, originalId);
    assert.equal(replay.statusCode, 200);
    assert.deepEqual(replay.json(), archivedWithdraw.json());

    const verified = await app.inject({
      url: `/api/admin/care-offers/${pendingForDecline.json().offer.id}`,
      headers: staff,
    });
    assert.equal(verified.statusCode, 200);
    assert.equal(verified.json().status, 'declined');
    assert.equal(verified.json().plot.displayId, formatDisplayId(archivedPlot.displayNumber));

    const qPlot1 = await prisma.plot.create({ data: { name: 'Queue 1', stage: 'active' } });
    const qPlot2 = await prisma.plot.create({ data: { name: 'Queue 2', stage: 'paused' } });
    const q1 = await submit(qPlot1.id);
    const q2 = await submit(qPlot2.id, other);
    assert.equal(q1.statusCode, 201);
    assert.equal(q2.statusCode, 201);

    const missing = await app.inject({ url: '/api/admin/care-offers?plotId=PG-999999', headers: staff });
    assert.equal(missing.statusCode, 200);
    assert.deepEqual(missing.json(), []);
    assert.equal(missing.headers['x-next-offset'], undefined);

    await prisma.careOffer.update({ where: { id: q1.json().offer.id }, data: { createdAt: new Date('2020-01-01') } });
    await prisma.careOffer.update({ where: { id: q2.json().offer.id }, data: { createdAt: new Date('2020-01-02') } });
    const page1 = await app.inject({ url: '/api/admin/care-offers?pageSize=1&offset=0', headers: staff });
    assert.equal(page1.statusCode, 200);
    assert.equal(page1.json().length, 1);
    assert.equal(page1.headers['x-next-offset'], '1');
    assert.equal(page1.headers['x-total-count'], undefined);
    const page2 = await app.inject({ url: '/api/admin/care-offers?pageSize=1&offset=1', headers: staff });
    assert.equal(page2.statusCode, 200);
    assert.equal(page2.headers['x-next-offset'], undefined);
    assert.equal(page1.json()[0].id, q1.json().offer.id);
    assert.equal(page2.json()[0].id, q2.json().offer.id);

    await prisma.user.update({ where: { id: anotherId }, data: { banned: true } });
    const inactiveInspect = await app.inject({ url: `/api/admin/care-offers/${q2.json().offer.id}`, headers: staff });
    assert.equal(inactiveInspect.json().canConfirm, false);
    assert.match(inactiveInspect.json().confirmationBlockReason, /no longer active/);
    assert.equal((await review(q2.json().offer.id, 'confirm')).statusCode, 422);
    assert.equal((await review(q2.json().offer.id, 'decline')).statusCode, 200);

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
    const reviewedByTemp = await review(q1.json().offer.id, 'decline', tempHeaders);
    assert.equal(reviewedByTemp.statusCode, 200);
    const beforeDelete = await prisma.careOffer.findUniqueOrThrow({ where: { id: q1.json().offer.id } });
    assert.equal(beforeDelete.reviewedById, tempAdmin.id);
    await prisma.user.delete({ where: { id: tempAdmin.id } });
    const preserved = await prisma.careOffer.findUnique({ where: { id: q1.json().offer.id } });
    assert.equal(preserved.status, 'declined');
    assert.equal(preserved.reviewedById, null);
    assert.ok(preserved.reviewedAt);
  });
});
