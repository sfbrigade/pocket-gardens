import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { StatusCodes } from 'http-status-codes';

import { today } from '#lib/maintenance-policy.js';
import { formatDisplayId } from '#lib/plot-display-id.js';
import { authenticate, build } from '#test/helper.js';

const PLANT_ALPHA_ID = 'a1111111-1111-4111-8111-111111111111';
const PLANT_BETA_ID = 'a2222222-2222-4222-8222-222222222222';

test('visitor observation reports API', async (t) => {
  const previousRateLimit = process.env.VISITOR_REPORT_RATE_LIMIT_MAX;
  process.env.VISITOR_REPORT_RATE_LIMIT_MAX = '100';
  t.after(() => {
    if (previousRateLimit === undefined) delete process.env.VISITOR_REPORT_RATE_LIMIT_MAX;
    else process.env.VISITOR_REPORT_RATE_LIMIT_MAX = previousRateLimit;
  });

  const app = await build(t);
  const { prisma } = app;
  let adminHeaders;
  let plot;

  t.beforeEach(async () => {
    adminHeaders = await authenticate(app, 'admin.user@test.com');
    plot = await prisma.plot.findFirst({ where: { name: 'Alpha Garden' } });
    await prisma.plot.update({ where: { id: plot.id }, data: { stage: 'active' } });
  });

  const submit = (payload, headers = {}, remoteAddress = '198.51.100.10') => app.inject({
    method: 'POST',
    url: '/api/visitor-reports',
    remoteAddress,
    headers,
    payload,
  });

  await t.test('anonymous visitors can submit by UUID or case-insensitive Display ID with minimal receipt and private headers', async () => {
    await prisma.plotPlant.create({
      data: { plotId: plot.id, plantId: PLANT_ALPHA_ID, state: 'current', quantity: 3 },
    });

    const displayId = formatDisplayId(plot.displayNumber).toLowerCase();
    const res = await submit({
      submissionId: randomUUID(),
      plotId: displayId,
      plantId: PLANT_ALPHA_ID,
      observedDate: today(),
      observations: ['Plants look dry'],
      notes: '  Wilting near the curb  ',
    });

    assert.equal(res.statusCode, StatusCodes.CREATED);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    assert.deepEqual(res.json(), { received: true });

    // Rejects a plant that is not recorded at this garden.
    const wrongPlant = await submit({
      submissionId: randomUUID(),
      plotId: plot.id,
      plantId: PLANT_BETA_ID,
      observedDate: today(),
      observations: ['Plants look dry'],
    });
    assert.equal(wrongPlant.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);

    // Accepts paused, preparing, and potential stages; rejects null stage.
    for (const stage of ['potential', 'preparing', 'paused']) {
      await prisma.plot.update({ where: { id: plot.id }, data: { stage } });
      const stageRes = await submit({
        submissionId: randomUUID(),
        plotId: plot.id,
        observedDate: today(),
        observations: ['Litter or dog waste'],
      });
      assert.equal(stageRes.statusCode, StatusCodes.CREATED, `expected 201 for stage ${stage}`);
    }

    await prisma.plot.update({ where: { id: plot.id }, data: { stage: null } });
    const unknownStage = await submit({
      submissionId: randomUUID(),
      plotId: plot.id,
      observedDate: today(),
      observations: ['Plants look dry'],
    });
    assert.equal(unknownStage.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
  });

  await t.test('simultaneous identical submissions create exactly one report and conflicting reuse returns 409', async () => {
    const payload = {
      submissionId: randomUUID(),
      plotId: plot.id,
      observedDate: today(),
      observations: ['Weeds taking over'],
      notes: 'Tall grass along the fence',
    };

    const [first, second] = await Promise.all([submit(payload), submit(payload)]);
    assert.deepEqual([first.statusCode, second.statusCode].sort(), [StatusCodes.OK, StatusCodes.CREATED]);
    assert.deepEqual(first.json(), { received: true });
    assert.deepEqual(second.json(), { received: true });

    const count = await prisma.visitorObservationReport.count({ where: { submissionId: payload.submissionId } });
    assert.equal(count, 1);

    const conflict = await submit({ ...payload, notes: 'Changed text' });
    assert.equal(conflict.statusCode, StatusCodes.CONFLICT);
    assert.doesNotMatch(conflict.body, /Tall grass/);
  });

  await t.test('archived gardens return 404 to anonymous submits and replays (ADR 0008), and 422 to signed-in submits', async () => {
    const submissionId = randomUUID();
    const payload = {
      submissionId,
      plotId: plot.id,
      observedDate: today(),
      observations: ['Plants look dry'],
    };

    const created = await submit(payload);
    assert.equal(created.statusCode, StatusCodes.CREATED);

    await prisma.plot.update({ where: { id: plot.id }, data: { stage: 'archived' } });

    // Anonymous retry after archival reveals no archived garden info.
    const anonReplay = await submit(payload);
    assert.equal(anonReplay.statusCode, StatusCodes.NOT_FOUND);
    assert.equal(anonReplay.body, '');

    // Anonymous fresh submit against archived garden also returns 404.
    const anonFresh = await submit({ ...payload, submissionId: randomUUID() });
    assert.equal(anonFresh.statusCode, StatusCodes.NOT_FOUND);

    // Signed-in fresh submit against archived garden returns 422 read-only.
    const userHeaders = await authenticate(app, 'regular.user@test.com');
    const signedInFresh = await submit({ ...payload, submissionId: randomUUID() }, userHeaders);
    assert.equal(signedInFresh.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.match(signedInFresh.body, /Archived gardens/);

    // Staff can still view and handle the previously submitted report after archival.
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=pending',
      headers: adminHeaders,
    });
    assert.equal(listRes.statusCode, StatusCodes.OK);
    const found = listRes.json().find((item) => item.plotId === plot.id);
    assert.ok(found);
    assert.equal(found.plotStage, 'archived');

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/visitor-reports/${found.id}`,
      headers: adminHeaders,
      payload: { status: 'handled' },
    });
    assert.equal(patchRes.statusCode, StatusCodes.OK);
    assert.equal(patchRes.json().status, 'handled');
  });

  await t.test('rate limiting enforces onRequest for malformed payloads and bodyLimit rejects >16 KiB with 413', async () => {
    process.env.VISITOR_REPORT_RATE_LIMIT_MAX = '2';
    t.after(() => { process.env.VISITOR_REPORT_RATE_LIMIT_MAX = '100'; });

    const ip = '198.51.100.77';
    // Malformed submissions must count against the onRequest rate limit.
    const bad1 = await app.inject({
      method: 'POST',
      url: '/api/visitor-reports',
      remoteAddress: ip,
      headers: { 'content-type': 'application/json' },
      payload: '{"broken":',
    });
    assert.equal(bad1.statusCode, StatusCodes.BAD_REQUEST);

    const bad2 = await submit({ plotId: 'not-a-plot' }, {}, ip);
    assert.equal(bad2.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);

    const limited = await submit({
      submissionId: randomUUID(),
      plotId: plot.id,
      observedDate: today(),
      observations: ['Plants look dry'],
    }, {}, ip);
    assert.equal(limited.statusCode, StatusCodes.TOO_MANY_REQUESTS);
    assert.equal(limited.headers['cache-control'], 'private, no-store');
    assert.ok(Number(limited.headers['retry-after']) > 0);
    assert.match(limited.json().message, /Too many reports/i);

    // Oversized body (> 16 KiB) returns 413 on a fresh IP.
    const huge = await submit({
      submissionId: randomUUID(),
      plotId: plot.id,
      observedDate: today(),
      notes: 'x'.repeat(18 * 1024),
    }, {}, '198.51.100.88');
    assert.equal(huge.statusCode, StatusCodes.REQUEST_TOO_LONG);
    assert.equal(huge.headers['cache-control'], 'private, no-store');
  });

  await t.test('staff review endpoints enforce admin access, ordering, pagination, atomic handling, and history isolation', async () => {
    const userHeaders = await authenticate(app, 'regular.user@test.com');
    const secondAdmin = await prisma.user.create({
      data: {
        firstName: 'Second',
        lastName: 'Staff',
        email: 'second.staff@test.com',
        role: 'admin',
        emailVerified: true,
      },
    });
    const secondAdminHeaders = await authenticate(app, secondAdmin.email);

    const reportIdPlaceholder = randomUUID();
    const adminRequests = [
      { method: 'GET', url: '/api/admin/visitor-reports' },
      { method: 'PATCH', url: `/api/admin/visitor-reports/${reportIdPlaceholder}`, payload: { status: 'handled' } },
    ];
    for (const req of adminRequests) {
      const unauth = await app.inject(req);
      assert.equal(unauth.statusCode, StatusCodes.UNAUTHORIZED);
      assert.equal(unauth.headers['cache-control'], 'private, no-store');

      const nonAdmin = await app.inject({ ...req, headers: userHeaders });
      assert.equal(nonAdmin.statusCode, StatusCodes.FORBIDDEN);
      assert.equal(nonAdmin.headers['cache-control'], 'private, no-store');
    }

    await prisma.user.update({ where: { email: 'admin.user@test.com' }, data: { banned: true } });
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/visitor-reports', headers: adminHeaders })).statusCode, StatusCodes.FORBIDDEN);
    await prisma.user.update({ where: { email: 'admin.user@test.com' }, data: { banned: false, emailVerified: false } });
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/visitor-reports', headers: adminHeaders })).statusCode, StatusCodes.FORBIDDEN);
    await prisma.user.update({ where: { email: 'admin.user@test.com' }, data: { emailVerified: true } });

    const beforeHistory = (await app.inject({ method: 'GET', url: `/api/plots/${plot.id}/history` })).json();
    const beforeMaintenance = (await app.inject({ method: 'GET', url: `/api/maintenance-records?plotId=${plot.id}` })).json();
    const beforePlot = (await app.inject({ method: 'GET', url: `/api/plots/${plot.id}` })).json();

    const older = await prisma.visitorObservationReport.create({
      data: {
        plotId: plot.id,
        submissionId: randomUUID(),
        submissionFingerprint: 'fp-older',
        observedDate: new Date('2026-12-20T00:00:00.000Z'),
        observations: ['Vandalism'],
        notes: 'Sign knocked over',
        createdAt: new Date('2026-12-20T10:00:00.000Z'),
      },
    });
    const newer = await prisma.visitorObservationReport.create({
      data: {
        plotId: plot.id,
        submissionId: randomUUID(),
        submissionFingerprint: 'fp-newer',
        observedDate: new Date('2026-12-21T00:00:00.000Z'),
        observations: ['Plants look dry'],
        notes: 'Needs water',
        createdAt: new Date('2026-12-21T10:00:00.000Z'),
      },
    });

    // Pending reports are ordered oldest first and paginate via X-Next-Offset.
    const page1 = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=pending&pageSize=1',
      headers: adminHeaders,
    });
    assert.equal(page1.statusCode, StatusCodes.OK);
    assert.equal(page1.headers['cache-control'], 'private, no-store');
    assert.equal(page1.headers['x-next-offset'], '1');
    assert.equal(page1.json().length, 1);
    assert.equal(page1.json()[0].id, older.id);
    assert.equal(page1.json()[0].isSensitive, true);
    assert.equal(page1.json()[0].plotDisplayId, formatDisplayId(plot.displayNumber));

    const page2 = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=pending&pageSize=1&offset=1',
      headers: adminHeaders,
    });
    assert.equal(page2.statusCode, StatusCodes.OK);
    assert.equal(page2.headers['x-next-offset'], undefined);
    assert.equal(page2.json()[0].id, newer.id);

    // Concurrent handling by two staff preserves the first handler's attribution.
    const [h1, h2] = await Promise.all([
      app.inject({ method: 'PATCH', url: `/api/admin/visitor-reports/${older.id}`, headers: adminHeaders, payload: { status: 'handled' } }),
      app.inject({ method: 'PATCH', url: `/api/admin/visitor-reports/${older.id}`, headers: secondAdminHeaders, payload: { status: 'handled' } }),
    ]);
    assert.equal(h1.statusCode, StatusCodes.OK);
    assert.equal(h2.statusCode, StatusCodes.OK);
    assert.equal(h1.json().handledBy.id, h2.json().handledBy.id);
    assert.equal(h1.json().handledAt, h2.json().handledAt);

    // Second handled report appears first in handled list (most recently handled first).
    await prisma.visitorObservationReport.update({
      where: { id: older.id },
      data: { handledAt: new Date('2026-12-22T09:00:00.000Z') },
    });
    const handledNewer = await app.inject({
      method: 'PATCH',
      url: `/api/admin/visitor-reports/${newer.id}`,
      headers: secondAdminHeaders,
      payload: { status: 'handled' },
    });
    assert.equal(handledNewer.statusCode, StatusCodes.OK);
    assert.equal(handledNewer.json().handledBy.id, secondAdmin.id);

    const handledList = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=handled',
      headers: adminHeaders,
    });
    assert.equal(handledList.statusCode, StatusCodes.OK);
    assert.deepEqual(handledList.json().map((row) => row.id), [newer.id, older.id]);

    // Missing report returns 404.
    const missing = await app.inject({
      method: 'PATCH',
      url: `/api/admin/visitor-reports/${randomUUID()}`,
      headers: adminHeaders,
      payload: { status: 'handled' },
    });
    assert.equal(missing.statusCode, StatusCodes.NOT_FOUND);

    // Submitting and handling never changes History, MaintenanceRecords, latestVisitDate, or plant inventory.
    assert.deepEqual((await app.inject({ method: 'GET', url: `/api/plots/${plot.id}/history` })).json(), beforeHistory);
    assert.deepEqual((await app.inject({ method: 'GET', url: `/api/maintenance-records?plotId=${plot.id}` })).json(), beforeMaintenance);
    const afterPlot = (await app.inject({ method: 'GET', url: `/api/plots/${plot.id}` })).json();
    assert.equal(afterPlot.latestVisitDate, beforePlot.latestVisitDate);
    assert.deepEqual(afterPlot.plants, beforePlot.plants);
  });
});
