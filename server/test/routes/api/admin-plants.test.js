import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test } from 'node:test';
import { StatusCodes } from 'http-status-codes';

import s3 from '#lib/s3.js';
import { savePlant } from '#models/plant.js';
import { assetExists, authenticate, build, upload } from '#test/helper.js';

const PLANT_ALPHA_ID = 'a1111111-1111-4111-8111-111111111111';
const PLANT_BETA_ID = 'a2222222-2222-4222-8222-222222222222';
const PLANT_GAMMA_ID = 'a3333333-3333-4333-8333-333333333333';

test('/api/admin/plants', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  let adminHeaders;
  t.beforeEach(async () => {
    adminHeaders = await authenticate(app, 'admin.user@test.com', 'test');
  });

  const create = (payload, headers = adminHeaders) => app.inject({
    method: 'POST',
    url: '/api/admin/plants',
    headers,
    payload,
  });
  const patch = (payload, id = PLANT_ALPHA_ID, headers = adminHeaders) => app.inject({
    method: 'PATCH',
    url: `/api/admin/plants/${id}`,
    headers,
    payload,
  });

  await t.test('access control requires an active administrator across reads and writes', async () => {
    const userHeaders = await authenticate(app, 'regular.user@test.com', 'test');
    const requests = [
      { method: 'GET', url: '/api/admin/plants' },
      { method: 'GET', url: `/api/admin/plants/${PLANT_ALPHA_ID}` },
      { method: 'POST', url: '/api/admin/plants', payload: {} },
      { method: 'PATCH', url: `/api/admin/plants/${PLANT_ALPHA_ID}`, payload: {} },
    ];

    async function assertStatus (headers, expected, label) {
      for (const req of requests) {
        const res = await app.inject({ ...req, headers });
        assert.equal(res.statusCode, expected, `${label} ${req.method} ${req.url}`);
      }
    }

    await assertStatus({}, StatusCodes.UNAUTHORIZED, 'unauth');
    await assertStatus(userHeaders, StatusCodes.FORBIDDEN, 'non-admin');

    await prisma.user.update({
      where: { email: 'admin.user@test.com' },
      data: { banned: true },
    });
    await assertStatus(adminHeaders, StatusCodes.FORBIDDEN, 'banned');

    await prisma.user.update({
      where: { email: 'admin.user@test.com' },
      data: { banned: false, emailVerified: false },
    });
    await assertStatus(adminHeaders, StatusCodes.FORBIDDEN, 'unverified');
  });

  await t.test('GET / browses alphabetically across fallback names, puts unnamed plants last, and omits legacy fields', async () => {
    const onlyCommon = await prisma.plant.create({
      data: { airtableId: 'recOnlyCommon', plantName: '   ', commonName: '\tAloe Vera\n', latinName: null },
    });
    const onlyLatin = await prisma.plant.create({
      data: { airtableId: 'recOnlyLatin', plantName: '\t\n ', commonName: '\r\n', latinName: 'Ceanothus griseus' },
    });
    const unnamed = await prisma.plant.create({
      data: { airtableId: 'recUnnamed', plantName: '\t\r\n', commonName: null, latinName: '' },
    });
    const plot = await prisma.plot.findFirst({ where: { name: 'Alpha Garden' } });
    await prisma.plotPlant.create({
      data: { plotId: plot.id, plantId: PLANT_ALPHA_ID, state: 'current' },
    });

    const response = await app.inject({ url: '/api/admin/plants', headers: adminHeaders });
    assert.equal(response.statusCode, StatusCodes.OK);
    assert.equal(response.headers['cache-control'], 'private, no-store');

    const data = response.json();
    assert.deepEqual(
      data.map(({ id }) => id),
      [onlyCommon.id, PLANT_ALPHA_ID, onlyLatin.id, PLANT_BETA_ID, PLANT_GAMMA_ID, unnamed.id]
    );
    const alpha = data.find(({ id }) => id === PLANT_ALPHA_ID);
    assert.equal(alpha.gardenCount, 1);
    assert.equal('locations' in alpha, false);
    assert.equal('numberPlanted' in alpha, false);
    assert.equal('airtableId' in alpha, false);
    assert.equal(data.find(({ id }) => id === PLANT_BETA_ID).gardenCount, 0);
  });

  await t.test('GET / searches across all name fields with typo tolerance and paginates with X-Next-Offset', async () => {
    await prisma.plant.createMany({
      data: Array.from({ length: 30 }, (_, index) => ({
        airtableId: `admin_extra_${index}`,
        plantName: `Browse plant ${String(index).padStart(2, '0')}`,
      })),
    });

    const page1 = await app.inject({ url: '/api/admin/plants?pageSize=25', headers: adminHeaders });
    assert.equal(page1.statusCode, StatusCodes.OK);
    assert.equal(page1.json().length, 25);
    assert.equal(page1.headers['x-next-offset'], '25');

    const page2 = await app.inject({ url: '/api/admin/plants?pageSize=25&offset=25', headers: adminHeaders });
    assert.equal(page2.statusCode, StatusCodes.OK);
    assert.equal(page2.json().length, 8);
    assert.equal(page2.headers['x-next-offset'], undefined);

    for (const term of ['Lavender', 'English Lavender', 'Lavandula angustifolia', 'Lavendr']) {
      const response = await app.inject({
        url: `/api/admin/plants?search=${encodeURIComponent(term)}&pageSize=1`,
        headers: adminHeaders,
      });
      assert.equal(response.statusCode, StatusCodes.OK, term);
      assert.equal(response.json()[0].id, PLANT_BETA_ID, term);
    }
  });

  await t.test('GET / rejects invalid pagination and NUL search bytes', async () => {
    for (const query of ['pageSize=0', 'pageSize=101', 'offset=-1', 'offset=2147483648', 'search=%00']) {
      const response = await app.inject({ url: `/api/admin/plants?${query}`, headers: adminHeaders });
      assert.equal(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY, query);
    }
  });

  await t.test('GET /:id returns ordered photos and derived PlotPlant gardens without maintenance-only or legacy data', async () => {
    const secondPhoto = await prisma.plantPhoto.create({
      data: { plantId: PLANT_ALPHA_ID, file: 'second.jpg', position: 2 },
    });
    const firstPhoto = await prisma.plantPhoto.create({
      data: { plantId: PLANT_ALPHA_ID, file: 'first.jpg', position: 1 },
    });
    const alphaPlot = await prisma.plot.findFirst({ where: { name: 'Alpha Garden' } });
    const betaPlot = await prisma.plot.findFirst({ where: { name: 'Beta Garden' } });
    const unnamedPlot = await prisma.plot.create({
      data: {
        airtableId: 'recUnnamedPlot',
        name: null,
        streetAddress: '   ',
        streetCityAddress: '999 Fallback Ave, SF',
        stage: 'preparing',
      },
    });
    const historyOnlyPlot = await prisma.plot.create({
      data: { airtableId: 'recHistoryOnly', name: 'History Only Garden', stage: 'active' },
    });

    await prisma.plotPlant.createMany({
      data: [
        { plotId: unnamedPlot.id, plantId: PLANT_ALPHA_ID, state: 'planned', quantity: 5, notes: 'Planned note' },
        { plotId: betaPlot.id, plantId: PLANT_ALPHA_ID, state: 'planned', quantity: 2 },
        { plotId: alphaPlot.id, plantId: PLANT_ALPHA_ID, state: 'current', quantity: 10, notes: 'Garden note' },
      ],
    });

    const maintenanceRecord = await prisma.maintenanceRecord.create({
      data: {
        airtableId: 'recHistOnlyMaint',
        plotId: historyOnlyPlot.id,
        activity: ['Planted'],
      },
    });
    await prisma.maintenanceRecordPlant.create({
      data: {
        maintenanceRecordId: maintenanceRecord.id,
        plantId: PLANT_ALPHA_ID,
        slot: 0,
        quantity: 3,
      },
    });

    const response = await app.inject({ url: `/api/admin/plants/${PLANT_ALPHA_ID}`, headers: adminHeaders });
    assert.equal(response.statusCode, StatusCodes.OK);
    assert.equal(response.headers['cache-control'], 'private, no-store');

    const data = response.json();
    assert.equal(data.id, PLANT_ALPHA_ID);
    assert.equal(data.plantName, 'California Poppy');
    assert.equal(data.commonName, 'Poppy');
    assert.equal(data.latinName, 'Eschscholzia californica');
    assert.equal('locations' in data, false);
    assert.equal('numberPlanted' in data, false);
    assert.equal('airtableId' in data, false);
    assert.deepEqual(data.photos, [
      { id: firstPhoto.id, url: `/api/assets/plant_photos/${firstPhoto.id}/file/first.jpg` },
      { id: secondPhoto.id, url: `/api/assets/plant_photos/${secondPhoto.id}/file/second.jpg` },
    ]);
    assert.deepEqual(data.gardens, [
      {
        plotId: alphaPlot.id,
        name: 'Alpha Garden',
        streetAddress: '100 Test St',
        stage: 'active',
        state: 'current',
      },
      {
        plotId: betaPlot.id,
        name: 'Beta Garden',
        streetAddress: betaPlot.streetAddress ?? betaPlot.streetCityAddress ?? null,
        stage: betaPlot.stage,
        state: 'planned',
      },
      {
        plotId: unnamedPlot.id,
        name: null,
        streetAddress: '999 Fallback Ave, SF',
        stage: 'preparing',
        state: 'planned',
      },
    ]);
  });

  await t.test('GET /:id handles plants with no garden links, 404, and 422', async () => {
    const empty = await app.inject({ url: `/api/admin/plants/${PLANT_GAMMA_ID}`, headers: adminHeaders });
    assert.equal(empty.statusCode, StatusCodes.OK);
    assert.deepEqual(empty.json().gardens, []);

    const missing = await app.inject({
      url: '/api/admin/plants/00000000-0000-4000-8000-000000000000',
      headers: adminHeaders,
    });
    assert.equal(missing.statusCode, StatusCodes.NOT_FOUND);
    assert.equal(missing.headers['cache-control'], 'private, no-store');

    const invalid = await app.inject({
      url: '/api/admin/plants/not-a-uuid',
      headers: adminHeaders,
    });
    assert.equal(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
  });

  await t.test('POST / creates a name-only searchable record with admin detail shape and no garden or history links', async () => {
    const response = await create({ plantName: '  Yarrow  ' });
    assert.equal(response.statusCode, StatusCodes.CREATED);
    assert.equal(response.headers['cache-control'], 'private, no-store');
    const created = response.json();
    assert.equal(created.plantName, 'Yarrow');
    assert.equal(created.commonName, null);
    assert.equal(created.latinName, null);
    assert.equal(created.characteristics, null);
    assert.equal(created.careInstructions, null);
    assert.deepEqual(created.photos, []);
    assert.deepEqual(created.gardens, []);
    assert.equal('airtableId' in created, false);
    assert.equal('locations' in created, false);
    assert.equal('numberPlanted' in created, false);

    const list = await app.inject({ url: '/api/admin/plants?search=Yarrow', headers: adminHeaders });
    assert.deepEqual(list.json().map(p => [p.id, p.plantName, p.gardenCount]), [[created.id, 'Yarrow', 0]]);
    const detail = (await app.inject({ url: `/api/admin/plants/${created.id}`, headers: adminHeaders })).json();
    assert.deepEqual(detail, created);
    assert.equal(await prisma.maintenanceRecordPlant.count({ where: { plantId: created.id } }), 0);

    const duplicate = await create({ plantName: 'Yarrow' });
    assert.equal(duplicate.statusCode, StatusCodes.CREATED);
    assert.notEqual(duplicate.json().id, created.id);
  });

  await t.test('reference text round trips through admin writes, admin detail, and public detail, never lists', async () => {
    const fields = {
      commonName: 'Milfoil',
      latinName: 'Achillea',
      characteristics: 'White flowers\nFernlike foliage',
      careInstructions: 'Full sun\nWater sparingly',
    };
    const created = (await create({ plantName: 'Yarrow', ...fields })).json();
    const { id } = created;
    for (const key of Object.keys(fields)) assert.equal(created[key], fields[key]);

    const patchRes = await patch({ characteristics: '  Pink flowers\nFine foliage  ' }, id);
    assert.equal(patchRes.statusCode, StatusCodes.OK);
    assert.equal(patchRes.headers['cache-control'], 'private, no-store');
    const updated = patchRes.json();
    assert.equal(updated.characteristics, 'Pink flowers\nFine foliage');
    assert.equal(updated.careInstructions, fields.careInstructions);
    assert.deepEqual((await app.inject({ url: `/api/admin/plants/${id}`, headers: adminHeaders })).json(), updated);

    const publicDetail = (await app.inject(`/api/plants/${id}`)).json();
    assert.equal(publicDetail.characteristics, updated.characteristics);
    assert.equal(publicDetail.careInstructions, updated.careInstructions);

    for (const url of ['/api/plants', '/api/admin/plants']) {
      const row = (await app.inject({ url, headers: adminHeaders })).json().find(p => p.id === id);
      assert.equal('characteristics' in row, false);
      assert.equal('careInstructions' in row, false);
    }

    const cleared = (await patch({
      commonName: null,
      latinName: null,
      characteristics: null,
      careInstructions: null,
    }, id)).json();
    for (const key of Object.keys(fields)) assert.equal(cleared[key], null);
  });

  await t.test('validates input, rejects legacy and protected fields, and checks effective name on imported rows', async () => {
    for (const data of [
      { plantName: null },
      { plantName: '  ' },
      { plantName: 'a'.repeat(201) },
      { commonName: 'x\0y' },
      { latinName: ' ' },
      { careInstructions: 'x'.repeat(10001) },
      { characteristics: 'a\0' },
      { id: PLANT_ALPHA_ID },
      { plots: [] },
      { airtableId: 'mine' },
      { locations: 'Bed D' },
      { numberPlanted: 3 },
      { Unknown: true },
      { photos: [{ id: PLANT_ALPHA_ID }, { id: PLANT_ALPHA_ID }] },
    ]) {
      assert.equal((await create({ plantName: 'Rose', ...data })).statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.equal((await patch(data)).statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    }

    for (const payload of [
      {},
      { plantName: 'Rose', photos: [{ id: PLANT_ALPHA_ID }] },
      { plantName: 'Rose', photos: [{ upload: '../photo.jpg' }] },
      {
        plantName: 'Rose',
        photos: [
          { upload: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg' },
          { upload: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg' },
        ],
      },
    ]) {
      assert.equal((await create(payload)).statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    }

    assert.equal((await patch({})).statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.equal((await patch({ plantName: 'Rose' }, 'invalid')).statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.equal((await patch({ plantName: 'Rose' }, randomUUID())).statusCode, StatusCodes.NOT_FOUND);

    for (const [plantName, message] of [
      ['  \t', 'Enter a plant name.'],
      [null, 'Enter a plant name.'],
      ['x'.repeat(201), 'Enter at most 200 characters.'],
    ]) {
      await prisma.plant.update({ where: { id: PLANT_ALPHA_ID }, data: { plantName } });
      const invalid = await patch({ photos: [] });
      assert.equal(invalid.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.deepEqual(invalid.json().errors, [{ path: 'plantName', message }]);
      assert.equal((await patch({ plantName: ' Poppy ' })).json().plantName, 'Poppy');
    }
  });

  await t.test('correcting shared details returns derived gardens and preserves identity, inventory, observations, and recorded care', async () => {
    const id = PLANT_ALPHA_ID;
    const gardens = await prisma.plot.findMany({ take: 2 });
    await prisma.plotPlant.createMany({
      data: gardens.map(({ id: plotId }, i) => ({
        plotId, plantId: id, state: i ? 'planned' : 'current', quantity: i + 1, notes: 'By the gate',
      })),
    });
    const snapshot = () => prisma.plant.findUniqueOrThrow({
      where: { id },
      include: {
        plots: { orderBy: { id: 'asc' }, include: { plot: true } },
        maintenanceRecordPlants: { include: { maintenanceRecord: true } },
      },
    });
    const before = await snapshot();
    assert.ok(before.maintenanceRecordPlants.length);
    const count = await prisma.plant.count();
    const changes = { plantName: 'Golden poppy', commonName: 'Poppy flower', careInstructions: 'Full sun' };
    const response = await patch(changes);
    assert.equal(response.statusCode, StatusCodes.OK);
    assert.equal(response.json().gardens.length, 2);
    const after = await snapshot();
    assert.deepEqual(after, { ...before, ...changes, updatedAt: after.updatedAt });
    assert.equal(await prisma.plant.count(), count);
  });

  await t.test('POST / and PATCH /:id retain, add, reorder, remove, and reject photos owned by another plant', async () => {
    const first = '11111111-1111-4111-8111-111111111111.jpg';
    const second = '22222222-2222-4222-8222-222222222222.jpg';
    const third = '33333333-3333-4333-8333-333333333333.jpg';
    await upload([
      ['640x480.jpg', first],
      ['640x480.jpg', second],
      ['640x480.jpg', third],
    ]);

    const created = await create({
      plantName: 'Gallery Plant',
      photos: [{ upload: first }, { upload: second }],
    });
    assert.equal(created.statusCode, StatusCodes.CREATED);
    const original = created.json();
    assert.equal(original.photos.length, 2);
    assert.ok(await assetExists(path.join('plant_photos', original.photos[0].id, 'file', first)));

    const response = await patch({
      photos: [{ id: original.photos[1].id }, { upload: third }],
    }, original.id);
    assert.equal(response.statusCode, StatusCodes.OK);
    const data = response.json();
    assert.equal(data.photos[0].id, original.photos[1].id);
    assert.notEqual(data.photos[1].id, original.photos[0].id);
    assert.notEqual(data.photos[1].id, original.photos[1].id);
    assert.match(data.photos[1].url, new RegExp(`/file/${third}$`));
    assert.equal(await assetExists(path.join('plant_photos', original.photos[0].id, 'file', first)), false);
    assert.ok(await assetExists(path.join('plant_photos', original.photos[1].id, 'file', second)));

    const foreign = await patch({ plantName: 'Changed', photos: [{ id: data.photos[0].id }] }, PLANT_BETA_ID);
    assert.equal(foreign.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.deepEqual(foreign.json().errors, [{
      path: 'photos',
      message: 'Photo does not belong to this plant',
    }]);
    assert.equal((await prisma.plant.findUniqueOrThrow({ where: { id: PLANT_BETA_ID } })).plantName, 'Lavender');

    const cleared = await patch({ photos: [] }, original.id);
    assert.equal(cleared.statusCode, StatusCodes.OK);
    assert.deepEqual(cleared.json().photos, []);
  });

  await t.test('photo failures preserve the original gallery and staged uploads for retry', async (t) => {
    const [first, second, third] = Array.from({ length: 3 }, () => `${randomUUID()}.jpg`);
    await upload([first, second, third].map(file => ['640x480.jpg', file]));
    const plant = (await create({ plantName: 'Original', photos: [{ upload: first }] })).json();
    const originalKey = `plant_photos/${plant.photos[0].id}/file/${first}`;
    const where = { id: plant.id };
    const before = await prisma.plant.findUniqueOrThrow({ where });
    const photos = [{ upload: second }, { upload: third }];
    const copy = s3.copyObject;
    const targets = [];
    const failure = t.mock.method(s3, 'copyObject', async (...args) => {
      targets.push(args[1]);
      await copy(...args);
      if (targets.length === 2) throw Object.assign(new Error('Missing'), { name: 'NoSuchKey' });
    });
    const response = await patch({ plantName: 'Changed', photos }, plant.id);
    assert.equal(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.equal(response.json().errors[0].path, 'photos');
    assert.deepEqual((await app.inject({ url: `/api/admin/plants/${plant.id}`, headers: adminHeaders })).json(), plant);
    assert.equal(targets.length, 2);
    for (const key of targets) assert.equal(await assetExists(key), false);
    for (const key of [originalKey, `_uploads/${second}`, `_uploads/${third}`]) assert.ok(await assetExists(key));
    failure.mock.restore();

    const saved = await patch({ photos }, plant.id);
    assert.equal(saved.statusCode, StatusCodes.OK);
    const photoUrl = saved.json().photos[0].url;
    const redirect = await app.inject(photoUrl);
    assert.equal(redirect.statusCode, StatusCodes.MOVED_TEMPORARILY);
    assert.equal(redirect.headers['cache-control'], 'private, no-store');
    assert.equal((await app.inject(photoUrl.replace(second, third))).statusCode, StatusCodes.NOT_FOUND);
    assert.ok((await prisma.plant.findUniqueOrThrow({ where })).updatedAt > before.updatedAt);
    for (const key of [originalKey, `_uploads/${second}`, `_uploads/${third}`]) assert.equal(await assetExists(key), false);

    t.mock.method(s3, 'deleteObject', async () => { throw new Error('Storage unavailable'); });
    const cleared = await patch({ photos: [] }, plant.id);
    assert.equal(cleared.statusCode, StatusCodes.OK);
    assert.deepEqual(cleared.json().photos, []);
    assert.equal((await app.inject(photoUrl)).statusCode, StatusCodes.NOT_FOUND);
  });

  await t.test('retains gallery objects until commit and preserves copies when the outcome is uncertain', async (t) => {
    const old = `${randomUUID()}.jpg`;
    const replacement = `${randomUUID()}.jpg`;
    await upload([['640x480.jpg', old], ['640x480.jpg', replacement]]);
    const plant = (await create({ plantName: 'Rose', photos: [{ upload: old }] })).json();
    const originalKey = `plant_photos/${plant.photos[0].id}/file/${old}`;
    const staged = `_uploads/${replacement}`;
    const body = { photos: [{ upload: replacement }] };
    const copy = t.mock.method(s3, 'copyObject');
    const log = { warn: t.mock.fn() };

    const rollback = {
      $transaction: callback => prisma.$transaction(async tx => {
        await callback(tx);
        throw Object.assign(new Error('Write conflict'), { code: 'P2034' });
      }),
    };
    await assert.rejects(savePlant(rollback, log, body, plant.id), /Write conflict/);
    assert.ok(await assetExists(originalKey));
    assert.ok(await assetExists(staged));
    assert.equal(await assetExists(copy.mock.calls[0].arguments[1]), false);
    assert.deepEqual((await app.inject({ url: `/api/admin/plants/${plant.id}`, headers: adminHeaders })).json(), plant);

    const lostAcknowledgment = {
      $transaction: async callback => {
        await prisma.$transaction(callback);
        throw new Error('Lost acknowledgment');
      },
    };
    await assert.rejects(savePlant(lostAcknowledgment, log, body, plant.id), /Lost acknowledgment/);
    const saved = (await app.inject({ url: `/api/admin/plants/${plant.id}`, headers: adminHeaders })).json();
    assert.ok(saved.photos[0].url.endsWith(replacement));
    assert.ok(await assetExists(`plant_photos/${saved.photos[0].id}/file/${replacement}`));
    assert.ok(await assetExists(staged));
    assert.equal(log.warn.mock.callCount(), 1);
  });

  await t.test('OpenAPI documents admin CRUD contracts and separates public read-only plant endpoints', () => {
    const { paths } = app.swagger();
    const schema = (route, status = 200) => route.responses[status].content['application/json'].schema;
    const adminCreate = paths['/api/admin/plants/'].post;
    const adminDetail = paths['/api/admin/plants/{id}'];

    for (const route of [adminCreate, adminDetail.patch]) {
      for (const code of [401, 403, 422]) assert.ok(route.responses[code]);
    }
    assert.deepEqual(adminCreate.requestBody.content['application/json'].schema.required, ['plantName']);
    assert.equal(paths['/api/plants/'].post, undefined);
    assert.equal(paths['/api/plants/{id}'].patch, undefined);

    for (const key of ['characteristics', 'careInstructions']) {
      for (const item of [
        schema(adminCreate, 201),
        schema(adminDetail.get),
        schema(adminDetail.patch),
        schema(paths['/api/plants/{id}'].get),
      ]) {
        assert.ok(item.properties[key]);
      }
      for (const url of ['/api/plants/', '/api/admin/plants/']) {
        assert.equal(schema(paths[url].get).items.properties[key], undefined);
      }
    }
    for (const item of [schema(adminCreate, 201), schema(adminDetail.get), schema(adminDetail.patch)]) {
      assert.ok(item.properties.gardens);
      assert.equal(item.properties.airtableId, undefined);
    }
  });
});
