import { test } from 'node:test';
import * as assert from 'node:assert';
import path from 'node:path';
import { StatusCodes } from 'http-status-codes';

import { assetExists, authenticate, build, upload } from '#test/helper.js';

const PLOT_ALPHA_ID = '11111111-1111-4111-8111-111111111111';
const PLOT_BETA_ID = '22222222-2222-4222-8222-222222222222';
const PERSON_ALPHA_ID = 'b1111111-1111-4111-8111-111111111111';
const PLANT_ALPHA_ID = 'a1111111-1111-4111-8111-111111111111';
const PLANT_BETA_ID = 'a2222222-2222-4222-8222-222222222222';
const RECORD_ALPHA_ID = 'c1111111-1111-4111-8111-111111111111';
const RECORD_BETA_ID = 'c2222222-2222-4222-8222-222222222222';

const validRecord = {
  submissionId: '55555555-aaaa-4555-8555-555555555555',
  date: '2026-09-02',
  activity: ['Watered'],
  plotId: PLOT_ALPHA_ID,
};

test('/api/maintenance-records', async (t) => {
  const app = await build(t);
  const { prisma } = app;

  await t.test('anonymous visitors can read but cannot submit maintenance updates', async () => {
    const capabilities = await app.inject({ url: '/api/maintenance-records/capabilities' });
    assert.strictEqual(capabilities.json().canCreate, false);
    assert.strictEqual(capabilities.json().canManage, false);
    const anonymous = await app.inject({ method: 'POST', url: '/api/maintenance-records', payload: validRecord });
    assert.strictEqual(anonymous.statusCode, StatusCodes.UNAUTHORIZED);
    assert.strictEqual(anonymous.headers['cache-control'], 'private, no-store');
  });

  await t.test('verified users can submit updates with private account attribution', async () => {
    const email = 'regular.user@test.com';
    const headers = await authenticate(app, email);
    const capabilities = await app.inject({ url: '/api/maintenance-records/capabilities', headers });
    assert.strictEqual(capabilities.json().canCreate, true);
    assert.strictEqual(capabilities.json().canManage, false);

    const response = await app.inject({ method: 'POST', url: '/api/maintenance-records', headers, payload: validRecord });
    assert.strictEqual(response.statusCode, StatusCodes.CREATED, response.body);
    const { id } = response.json();
    const { createdById } = await prisma.maintenanceRecord.findUniqueOrThrow({ where: { id } });
    const { id: userId } = await prisma.user.findUniqueOrThrow({ where: { email } });
    assert.strictEqual(createdById, userId);
    const publicRecord = (await app.inject({ url: `/api/maintenance-records/${id}` })).json();
    for (const record of [response.json(), publicRecord]) {
      assert.strictEqual(record.credit, 'Community contributor');
      assert.strictEqual(record.createdById, undefined);
      assert.strictEqual(record.volunteerId, null);
    }

    const denied = await app.inject({ method: 'PATCH', url: `/api/maintenance-records/${id}`, headers, payload: { notes: 'Change' } });
    assert.strictEqual(denied.statusCode, StatusCodes.FORBIDDEN);
  });

  for (const data of [{ emailVerified: false }, { banned: true }]) {
    await t.test(`inactive users cannot submit updates: ${JSON.stringify(data)}`, async () => {
      const email = 'regular.user@test.com';
      const headers = await authenticate(app, email);
      await prisma.user.update({ where: { email }, data });
      const capabilities = await app.inject({ url: '/api/maintenance-records/capabilities', headers });
      assert.strictEqual(capabilities.json().canCreate, false);
      const response = await app.inject({ method: 'POST', url: '/api/maintenance-records', headers, payload: validRecord });
      assert.strictEqual(response.statusCode, StatusCodes.FORBIDDEN);
    });
  }

  await t.test('GET / returns stable camelCase records newest first', async () => {
    const response = await app.inject({ url: '/api/maintenance-records' });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data.map(({ id }) => id), [
      RECORD_ALPHA_ID,
      RECORD_BETA_ID,
      'c3333333-3333-4333-8333-333333333333',
      'c4444444-4444-4444-8444-444444444444',
    ]);
    assert.deepStrictEqual(data[0].plants, [
      { id: 'd2222222-2222-4222-8222-222222222222', plantId: PLANT_ALPHA_ID, quantity: 4, name: 'California Poppy' },
      { id: 'd1111111-1111-4111-8111-111111111111', plantId: PLANT_BETA_ID, quantity: 2, name: 'Lavender' },
    ]);
    assert.deepStrictEqual(data[0].photos, []);
    assert.strictEqual(data[0].cleanupPending, undefined);
    assert.strictEqual(data[0].authorRole, 'community');
    assert.strictEqual(data[0].credit, 'Alex Gardener');
    assert.strictEqual(data[0].date, '2026-08-20');
    assert.strictEqual(data[0].plotName, 'Alpha Garden');
    assert.strictEqual(data[0].plotStreetAddress, '100 Test St');
    assert.strictEqual(data[0].estNextVisit, '2026-09-03');
    assert.strictEqual(data[0].createdTime, undefined);
    assert.strictEqual(data[0].airtableId, undefined);
    assert.strictEqual(data[3].date, null);
    assert.strictEqual(data[3].plotId, null);
  });

  await t.test('a restricted imported visit retains credit without a public volunteer link', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    const url = `/api/maintenance-records/${RECORD_ALPHA_ID}`;
    const byVolunteer = `/api/maintenance-records?volunteerId=${PERSON_ALPHA_ID}`;
    const payload = { observations: ['Vandalism'], mutationId: crypto.randomUUID(), version: 1 };
    const edit = await app.inject({ method: 'PATCH', url, headers, payload });
    assert.strictEqual(edit.statusCode, StatusCodes.OK, edit.body);
    const visit = (await app.inject({ url })).json();
    assert.strictEqual(visit.credit, 'Alex Gardener');
    assert.strictEqual(visit.volunteerId, null);
    assert.deepStrictEqual((await app.inject({ url: byVolunteer })).json(), []);
    const [staffVisit] = (await app.inject({ url: byVolunteer, headers })).json();
    assert.strictEqual(staffVisit.id, RECORD_ALPHA_ID);
    assert.strictEqual(staffVisit.volunteerId, PERSON_ALPHA_ID);
  });

  await t.test('GET / returns plot address when plot name is missing', async () => {
    const plot = await prisma.plot.create({
      data: {
        airtableId: 'recTestUnnamedPlot',
        streetAddress: '300 Test St',
      },
    });

    await prisma.maintenanceRecord.create({
      data: {
        airtableId: 'recTestUnnamedPlotVisit',
        plotId: plot.id,
        activity: ['Watered'],
      },
    });

    const response = await app.inject({
      url: `/api/maintenance-records?plotId=${plot.id}`,
    });

    assert.strictEqual(response.statusCode, StatusCodes.OK);

    const data = JSON.parse(response.payload);
    assert.strictEqual(data.length, 1);
    assert.strictEqual(data[0].plotName, null);
    assert.strictEqual(data[0].plotStreetAddress, '300 Test St');
  });

  await t.test('GET / paginates and filters by plot, volunteer, and inclusive dates', async () => {
    const page1 = await app.inject({ url: '/api/maintenance-records?pageSize=1' });
    assert.strictEqual(page1.statusCode, StatusCodes.OK);
    assert.strictEqual(JSON.parse(page1.payload).length, 1);
    assert.strictEqual(page1.headers['x-next-offset'], '1');

    const page2 = await app.inject({
      url: `/api/maintenance-records?pageSize=1&offset=${page1.headers['x-next-offset']}`,
    });
    assert.strictEqual(JSON.parse(page2.payload)[0].id, RECORD_BETA_ID);

    const plot = await app.inject({
      url: `/api/maintenance-records?plotId=${PLOT_BETA_ID}`,
    });
    assert.deepStrictEqual(JSON.parse(plot.payload).map(({ id }) => id), [
      'c3333333-3333-4333-8333-333333333333',
    ]);

    const missingPlot = await app.inject({
      url: '/api/maintenance-records?plotId=00000000-0000-0000-0000-000000000000',
    });
    assert.strictEqual(missingPlot.statusCode, StatusCodes.OK);
    assert.deepStrictEqual(missingPlot.json(), []);

    const volunteer = await app.inject({
      url: `/api/maintenance-records?volunteerId=${PERSON_ALPHA_ID}`,
    });
    assert.deepStrictEqual(JSON.parse(volunteer.payload).map(({ id }) => id), [RECORD_ALPHA_ID]);

    const dates = await app.inject({
      url: '/api/maintenance-records?from=2026-08-20&to=2026-08-20',
    });
    assert.deepStrictEqual(JSON.parse(dates.payload).map(({ id }) => id), [
      RECORD_ALPHA_ID,
      RECORD_BETA_ID,
    ]);
  });

  await t.test('GET / rejects invalid filters', async () => {
    for (const query of [
      'pageSize=1.5',
      'pageSize=0',
      'offset=-1',
      'offset=nope',
      'plotId=nope',
      'plotId=------------------------------------',
      'from=2026-02-30',
      'from=2026-09-02&to=2026-09-01',
      'unknown=true',
    ]) {
      const response = await app.inject({ url: `/api/maintenance-records?${query}` });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.strictEqual(response.headers['cache-control'], 'private, no-store');
      assert.ok(JSON.parse(response.payload).errors.length);
    }
  });

  await t.test('public garden IDs resolve and hidden records/photos stay out of history', async () => {
    await prisma.maintenanceRecord.update({ where: { id: RECORD_BETA_ID }, data: { deletedAt: new Date() } });
    await prisma.maintenanceRecordPhoto.create({ data: { maintenanceRecordId: RECORD_ALPHA_ID, file: 'hidden.jpg', pendingRemovalAt: new Date() } });
    const response = await app.inject({ url: '/api/maintenance-records?plotId=recPlotAlpha' });
    assert.strictEqual(response.statusCode, 200);
    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data.map(({ id }) => id), [RECORD_ALPHA_ID]);
    assert.strictEqual(data[0].plotId, PLOT_ALPHA_ID);
    assert.strictEqual(data[0].gardenId, undefined);
    assert.deepStrictEqual(data[0].photos, []);
    assert.ok(data[0].credit);
    assert.ok(data[0].plants[0].name);
    assert.strictEqual(data[0].createdById, undefined);
    const visible = await app.inject({ url: `/api/maintenance-records/${RECORD_ALPHA_ID}` });
    assert.strictEqual(visible.statusCode, 200);
    assert.deepStrictEqual(visible.json().photos, []);
    assert.strictEqual(visible.json().cleanupPending, undefined);
    assert.strictEqual((await app.inject({ url: `/api/maintenance-records/${RECORD_BETA_ID}` })).statusCode, 404);
  });

  await t.test('GET /:id returns one record and validates the id', async () => {
    const photo = await prisma.maintenanceRecordPhoto.create({
      data: { maintenanceRecordId: RECORD_ALPHA_ID, file: 'visit.jpg', position: 0 },
    });
    const response = await app.inject({ url: `/api/maintenance-records/${RECORD_ALPHA_ID}` });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.deepStrictEqual(data.photos, [{
      id: photo.id,
      url: `/api/assets/maintenance_record_photos/${photo.id}/file/visit.jpg`,
    }]);

    const missing = await app.inject({
      url: '/api/maintenance-records/00000000-0000-4000-8000-000000000000',
    });
    assert.strictEqual(missing.statusCode, StatusCodes.NOT_FOUND);
    const invalid = await app.inject({ url: '/api/maintenance-records/not-a-uuid' });
    assert.strictEqual(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
  });

  await t.test('POST / creates scalar and related data', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    const capabilities = await app.inject({ url: '/api/maintenance-records/capabilities', headers });
    assert.strictEqual(capabilities.json().canCreate, true);
    assert.strictEqual(capabilities.json().canManage, true);
    const filename = '11111111-aaaa-4111-8111-111111111111.jpg';
    await upload([['640x480.jpg', filename]]);
    const response = await app.inject({
      method: 'POST',
      url: '/api/maintenance-records',
      headers,
      payload: {
        ...validRecord,
        activity: ['Watered', 'Planted'],
        notes: 'New growth',
        estNextVisit: '2026-09-16',
        plants: [
          { plantId: PLANT_BETA_ID, quantity: 2 },
          { plantId: PLANT_ALPHA_ID },
        ],
        photos: [{ upload: filename }],
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.CREATED);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.date, '2026-09-02');
    assert.strictEqual(data.notes, 'New growth');
    assert.deepStrictEqual(data.plants.map(({ id, ...plant }) => plant), [
      { plantId: PLANT_BETA_ID, quantity: 2, name: 'Lavender' },
      { plantId: PLANT_ALPHA_ID, quantity: null, name: 'California Poppy' },
    ]);
    assert.strictEqual(data.photos.length, 1);

    const row = await prisma.maintenanceRecord.findUnique({
      where: { id: data.id },
      include: { plants: { orderBy: { slot: 'asc' } }, photos: true },
    });
    assert.match(row.airtableId, /^pg_[0-9a-f-]{36}$/);
    assert.deepStrictEqual(row.plants.map(({ slot }) => slot), [1, 2]);
    assert.deepStrictEqual(data.plants.map(({ id }) => id), row.plants.map(({ id }) => id));
    assert.ok(await assetExists(path.join(
      'maintenance_record_photos', row.photos[0].id, 'file', filename
    )));
  });

  await t.test('POST / rejects malformed bodies', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    const invalidPayloads = [
      {},
      { ...validRecord, date: '2026-02-30' },
      { ...validRecord, activity: [] },
      { ...validRecord, activity: ['Watered', 'Watered'] },
      { ...validRecord, unknown: true },
      { ...validRecord, plants: [{ plantId: PLANT_ALPHA_ID, quantity: 0 }] },
      {
        ...validRecord,
        plants: [{ plantId: PLANT_ALPHA_ID }, { plantId: PLANT_ALPHA_ID }],
      },
      { ...validRecord, photos: [{ id: RECORD_ALPHA_ID }] },
      { ...validRecord, photos: [{ upload: '../visit.jpg' }] },
    ];
    for (const payload of invalidPayloads) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/maintenance-records',
        headers,
        payload,
      });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.ok(JSON.parse(response.payload).errors.length);
    }
  });

  await t.test('POST / validates relationships before creating anything', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    const before = await prisma.maintenanceRecord.count();
    for (const payload of [
      { ...validRecord, plotId: '00000000-0000-4000-8000-000000000000' },
      {
        ...validRecord,
        plants: [{ plantId: '00000000-0000-4000-8000-000000000000' }],
      },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/maintenance-records',
        headers,
        payload,
      });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    }
    assert.strictEqual(await prisma.maintenanceRecord.count(), before);
  });

  await t.test('PATCH /:id updates scalars and replaces or clears plants', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/maintenance-records/${RECORD_ALPHA_ID}`,
      headers,
      payload: {
        version: 1,
        mutationId: crypto.randomUUID(),
        date: '2026-08-21',
        notes: null,
        estNextVisit: null,
        plants: [{ plantId: PLANT_BETA_ID, quantity: 5 }],
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.date, '2026-08-21');
    assert.strictEqual(data.notes, null);
    assert.strictEqual(data.estNextVisit, null);
    assert.strictEqual(data.volunteerId, PERSON_ALPHA_ID);
    assert.deepStrictEqual(data.plants.map(({ id, ...plant }) => plant), [{ plantId: PLANT_BETA_ID, quantity: 5, name: 'Lavender' }]);

    const oldUpdatedAt = new Date('2000-01-01T00:00:00.000Z');
    await prisma.maintenanceRecord.update({
      where: { id: RECORD_ALPHA_ID },
      data: { updatedAt: oldUpdatedAt },
    });
    const cleared = await app.inject({
      method: 'PATCH',
      url: `/api/maintenance-records/${RECORD_ALPHA_ID}`,
      headers,
      payload: { version: data.version, mutationId: crypto.randomUUID(), plants: [] },
    });
    assert.strictEqual(cleared.statusCode, StatusCodes.OK);
    const clearedData = JSON.parse(cleared.payload);
    assert.deepStrictEqual(clearedData.plants, []);
    assert.notStrictEqual(clearedData.updatedAt, oldUpdatedAt.toISOString());
  });

  await t.test('PATCH /:id rejects invalid changes and preserves the record', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    for (const payload of [
      {},
      { date: null },
      { activity: [] },
      { plotId: null },
      { volunteerId: null },
      { unknown: true },
      { plants: [{ plantId: '00000000-0000-4000-8000-000000000000' }] },
    ]) {
      const response = await app.inject({
        method: 'PATCH',
        url: `/api/maintenance-records/${RECORD_BETA_ID}`,
        headers,
        payload: { version: 1, mutationId: crypto.randomUUID(), ...payload },
      });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    }
    const row = await prisma.maintenanceRecord.findUnique({ where: { id: RECORD_BETA_ID } });
    assert.strictEqual(row.date.toISOString(), '2026-08-20T00:00:00.000Z');
    assert.deepStrictEqual(row.activity, ['Mulched']);
  });

  await t.test('PATCH /:id retains, adds, reorders, and removes photos', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    const first = '22222222-aaaa-4222-8222-222222222222.jpg';
    const second = '33333333-aaaa-4333-8333-333333333333.jpg';
    const third = '44444444-aaaa-4444-8444-444444444444.jpg';
    await upload([
      ['640x480.jpg', first],
      ['640x480.jpg', second],
      ['640x480.jpg', third],
    ]);
    const created = await app.inject({
      method: 'POST',
      url: '/api/maintenance-records',
      headers,
      payload: { ...validRecord, photos: [{ upload: first }, { upload: second }] },
    });
    const original = JSON.parse(created.payload);
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/maintenance-records/${original.id}`,
      headers,
      payload: {
        version: original.version,
        mutationId: crypto.randomUUID(),
        photos: [{ id: original.photos[1].id }, { upload: third }],
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.photos[0].id, original.photos[1].id);
    assert.match(data.photos[1].url, new RegExp(`/file/${third}$`));
    assert.strictEqual(await assetExists(path.join(
      'maintenance_record_photos', original.photos[0].id, 'file', first
    )), false);

    const cleared = await app.inject({
      method: 'PATCH',
      url: `/api/maintenance-records/${original.id}`,
      headers,
      payload: { version: data.version, mutationId: crypto.randomUUID(), photos: [] },
    });
    assert.deepStrictEqual(JSON.parse(cleared.payload).photos, []);
  });

  await t.test('PATCH /:id rejects photos owned by another record', async () => {
    const headers = await authenticate(app, 'admin.user@test.com');
    const photo = await prisma.maintenanceRecordPhoto.create({
      data: { maintenanceRecordId: RECORD_ALPHA_ID, file: 'owned.jpg', position: 0 },
    });
    const response = await app.inject({
      method: 'PATCH',
      url: `/api/maintenance-records/${RECORD_BETA_ID}`,
      headers,
      payload: { version: 1, mutationId: crypto.randomUUID(), photos: [{ id: photo.id }] },
    });
    assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.deepStrictEqual(JSON.parse(response.payload).errors, [{
      path: 'photos',
      message: 'Photo does not belong to this maintenance record',
    }]);
  });
});
