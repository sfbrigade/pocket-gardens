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
  const previousLimit = process.env.VISITOR_REPORT_RATE_LIMIT_MAX;
  process.env.VISITOR_REPORT_RATE_LIMIT_MAX = '6';
  t.after(() => {
    if (previousLimit === undefined) delete process.env.VISITOR_REPORT_RATE_LIMIT_MAX;
    else process.env.VISITOR_REPORT_RATE_LIMIT_MAX = previousLimit;
  });
  const app = await build(t);
  const { prisma } = app;
  const plot = await prisma.plot.findFirstOrThrow({ where: { name: 'Alpha Garden' } });
  let address = 0;
  t.beforeEach(() => { address++; });

  const submit = (payload, headers = {}, remoteAddress = `198.51.100.${address}`) => app.inject({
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
      reporterContact: '  passerby@example.com  ',
    });

    assert.equal(res.statusCode, StatusCodes.CREATED);
    assert.equal(res.headers['cache-control'], 'private, no-store');
    assert.deepEqual(res.json(), { received: true });

    const stored = await prisma.visitorObservationReport.findFirstOrThrow();
    assert.equal(stored.plotId, plot.id);
    assert.equal(stored.plotUncertain, false);
    assert.equal(stored.plantId, PLANT_ALPHA_ID);
    assert.equal(stored.notes, 'Wilting near the curb');
    assert.equal(stored.reporterContact, 'passerby@example.com');

    const uncertain = await submit({
      submissionId: randomUUID(),
      plotId: plot.id,
      plotUncertain: true,
      observedDate: today(),
      observations: ['Litter or dog waste'],
    }, {}, '198.51.100.11');
    assert.equal(uncertain.statusCode, StatusCodes.CREATED);
    const storedUncertain = await prisma.visitorObservationReport.findFirstOrThrow({ where: { plotUncertain: true } });
    assert.equal(storedUncertain.plotId, plot.id);
    assert.equal(storedUncertain.plantId, null);

    const wrongPlant = await submit({
      submissionId: randomUUID(),
      plotId: plot.id,
      plantId: PLANT_BETA_ID,
      observedDate: today(),
      observations: ['Plants look dry'],
    });
    assert.equal(wrongPlant.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);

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
    const adminHeaders = await authenticate(app, 'admin.user@test.com');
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

    const anonReplay = await submit(payload);
    assert.equal(anonReplay.statusCode, StatusCodes.NOT_FOUND);
    assert.equal(anonReplay.body, '');

    const anonFresh = await submit({ ...payload, submissionId: randomUUID() });
    assert.equal(anonFresh.statusCode, StatusCodes.NOT_FOUND);

    const userHeaders = await authenticate(app, 'regular.user@test.com');
    const signedInFresh = await submit({ ...payload, submissionId: randomUUID() }, userHeaders);
    assert.equal(signedInFresh.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.match(signedInFresh.body, /Archived gardens/);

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
      payload: { status: 'done' },
    });
    assert.equal(patchRes.statusCode, StatusCodes.OK);
    assert.equal(patchRes.json().status, 'done');
  });

  await t.test('rate limiting enforces onRequest for malformed payloads and bodyLimit rejects >16 KiB with 413', async () => {
    const ip = '198.51.100.77';
    const bad1 = await app.inject({
      method: 'POST',
      url: '/api/visitor-reports',
      remoteAddress: ip,
      headers: { 'content-type': 'application/json' },
      payload: '{"broken":',
    });
    assert.equal(bad1.statusCode, StatusCodes.BAD_REQUEST);

    for (let i = 1; i < 6; i++) {
      const invalid = await submit({ plotId: 'not-a-plot' }, {}, ip);
      assert.equal(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    }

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
    const adminHeaders = await authenticate(app, 'admin.user@test.com');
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
      { method: 'PATCH', url: `/api/admin/visitor-reports/${reportIdPlaceholder}`, payload: { status: 'done' } },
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

    const invalid = await app.inject({ url: '/api/admin/visitor-reports?pageSize=0', headers: adminHeaders });
    assert.equal(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.equal(invalid.headers['cache-control'], 'private, no-store');

    async function publicGardenState () {
      async function get (url) {
        const res = await app.inject({ method: 'GET', url });
        assert.equal(res.statusCode, StatusCodes.OK, url);
        return res.json();
      }
      const { latestVisitDate, plants } = await get(`/api/plots/${plot.id}`);
      return {
        latestVisitDate,
        plants,
        history: await get(`/api/plots/${plot.id}/history`),
        maintenance: await get(`/api/maintenance-records?plotId=${plot.id}`),
      };
    }

    const before = await publicGardenState();
    assert.ok(before.latestVisitDate && before.history.length && before.maintenance.length);
    assert.ok(Array.isArray(before.plants));
    const payload = { plotId: plot.id, observedDate: today(), submissionId: randomUUID() };
    const first = await submit({
      ...payload,
      plotUncertain: true,
      observations: ['Vandalism'],
      notes: 'Sign knocked over',
      reporterContact: '415-555-0199',
    });
    assert.equal(first.statusCode, StatusCodes.CREATED);
    const older = await prisma.visitorObservationReport.update({
      where: { submissionId: payload.submissionId },
      data: { createdAt: new Date('2000-01-01') },
    });
    const second = await submit({ ...payload, submissionId: randomUUID(), notes: 'Needs water' });
    assert.equal(second.statusCode, StatusCodes.CREATED);
    assert.deepEqual(await publicGardenState(), before);

    const page1 = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=pending&pageSize=1',
      headers: adminHeaders,
    });
    assert.equal(page1.statusCode, StatusCodes.OK);
    assert.equal(page1.headers['cache-control'], 'private, no-store');
    assert.equal(page1.headers['x-next-offset'], '1');
    assert.equal(page1.headers['x-total-count'], undefined);
    assert.equal(page1.json().length, 1);
    assert.equal(page1.json()[0].id, older.id);
    assert.equal(page1.json()[0].isSensitive, true);
    assert.equal(page1.json()[0].plotUncertain, true);
    assert.equal(page1.json()[0].reporterContact, '415-555-0199');
    assert.equal(page1.json()[0].plotDisplayId, formatDisplayId(plot.displayNumber));

    const page2 = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=pending&pageSize=1&offset=1',
      headers: adminHeaders,
    });
    assert.equal(page2.statusCode, StatusCodes.OK);
    assert.equal(page2.headers['x-next-offset'], undefined);
    const [newer] = page2.json();
    assert.equal(newer.notes, 'Needs water');
    assert.equal(newer.observedDate, payload.observedDate);
    assert.deepEqual(newer.observations, []);

    const [h1, h2] = await Promise.all([
      app.inject({ method: 'PATCH', url: `/api/admin/visitor-reports/${older.id}`, headers: adminHeaders, payload: { status: 'done' } }),
      app.inject({ method: 'PATCH', url: `/api/admin/visitor-reports/${older.id}`, headers: secondAdminHeaders, payload: { status: 'dismissed' } }),
    ]);
    assert.equal(h1.statusCode, StatusCodes.OK);
    assert.equal(h2.statusCode, StatusCodes.OK);
    assert.equal(h1.json().status, h2.json().status);
    assert.equal(h1.json().handledBy.id, h2.json().handledBy.id);
    assert.equal(h1.json().handledAt, h2.json().handledAt);

    const originalHandler = h1.json().handledBy.id;
    assert.equal(h1.json().status, originalHandler === secondAdmin.id ? 'dismissed' : 'done');
    const retry = await app.inject({
      method: 'PATCH',
      url: `/api/admin/visitor-reports/${older.id}`,
      headers: originalHandler === secondAdmin.id ? adminHeaders : secondAdminHeaders,
      payload: { status: 'followup' },
    });
    assert.equal(retry.statusCode, StatusCodes.OK);
    assert.deepEqual(retry.json(), h1.json());

    await prisma.visitorObservationReport.update({
      where: { id: older.id },
      data: { handledAt: new Date('2000-01-02') },
    });
    const flagged = await app.inject({
      method: 'PATCH',
      url: `/api/admin/visitor-reports/${newer.id}`,
      headers: adminHeaders,
      payload: { status: 'followup' },
    });
    assert.equal(flagged.statusCode, StatusCodes.OK);
    assert.equal(flagged.json().status, 'followup');

    const followupList = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=followup',
      headers: adminHeaders,
    });
    assert.equal(followupList.statusCode, StatusCodes.OK);
    assert.deepEqual(followupList.json().map((row) => row.id), [newer.id]);

    const resolution = h1.json().status === 'done' ? 'dismissed' : 'done';
    const resolvedNewer = await app.inject({
      method: 'PATCH',
      url: `/api/admin/visitor-reports/${newer.id}`,
      headers: secondAdminHeaders,
      payload: { status: resolution },
    });
    assert.equal(resolvedNewer.statusCode, StatusCodes.OK);
    assert.equal(resolvedNewer.json().status, resolution);
    assert.equal(resolvedNewer.json().handledBy.id, secondAdmin.id);

    const handledList = await app.inject({
      method: 'GET',
      url: '/api/admin/visitor-reports?status=handled',
      headers: adminHeaders,
    });
    assert.equal(handledList.statusCode, StatusCodes.OK);
    assert.deepEqual(handledList.json().map((row) => row.id), [newer.id, older.id]);

    const missing = await app.inject({
      method: 'PATCH',
      url: `/api/admin/visitor-reports/${randomUUID()}`,
      headers: adminHeaders,
      payload: { status: 'done' },
    });
    assert.equal(missing.statusCode, StatusCodes.NOT_FOUND);

    assert.deepEqual(await publicGardenState(), before);
  });
});
