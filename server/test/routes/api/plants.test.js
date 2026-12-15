import { test } from 'node:test';
import * as assert from 'node:assert';
import { StatusCodes } from 'http-status-codes';
import path from 'path';
import { randomUUID } from 'node:crypto';
import s3 from '#lib/s3.js';
import { savePlant } from '#models/plant.js';

import { assetExists, authenticate, build, upload } from '#test/helper.js';

const PLANT_ALPHA_ID = 'a1111111-1111-4111-8111-111111111111';
const PLANT_BETA_ID = 'a2222222-2222-4222-8222-222222222222';

test('/api/plants', async (t) => {
  const app = await build(t);
  const { prisma } = app;

  await t.test('GET / returns all plants', async () => {
    const response = await app.inject({ url: '/api/plants' });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.length, 3);
    assert.strictEqual(data[0].id, PLANT_ALPHA_ID);
    assert.strictEqual(data[0].plantName, 'California Poppy');
  });

  await t.test('GET / paginates with X-Next-Offset', async () => {
    const response = await app.inject({
      url: '/api/plants?pageSize=1',
    });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.length, 1);
    assert.ok(response.headers['x-next-offset']);

    const page2 = await app.inject({
      url: `/api/plants?pageSize=1&offset=${response.headers['x-next-offset']}`,
    });
    const data2 = JSON.parse(page2.payload);
    assert.strictEqual(data2.length, 1);
    assert.notStrictEqual(data2[0].id, data[0].id);
  });

  await t.test('GET / rejects invalid pagination', async () => {
    for (const query of ['pageSize=1.5', 'pageSize=-1', 'offset=-1', 'offset=nope']) {
      const response = await app.inject({ url: `/api/plants?${query}` });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.ok(JSON.parse(response.payload).errors.length);
    }
  });

  await t.test('GET /:id returns a plant by id', async () => {
    const photo = await prisma.plantPhoto.create({
      data: {
        plantId: PLANT_ALPHA_ID,
        file: 'a.jpg',
        position: 0,
      },
    });
    const response = await app.inject({ url: `/api/plants/${PLANT_ALPHA_ID}` });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.id, PLANT_ALPHA_ID);
    assert.strictEqual(data.plantName, 'California Poppy');
    assert.strictEqual(data.locations, 'Bed A');
    assert.strictEqual(data.numberPlanted, 12);
    assert.deepStrictEqual(data.photos, [{
      id: photo.id,
      url: `/api/assets/plant_photos/${photo.id}/file/a.jpg`,
    }]);
  });

  await t.test('GET /:id returns 404 when missing', async () => {
    const response = await app.inject({
      url: '/api/plants/00000000-0000-4000-8000-000000000000',
    });
    assert.strictEqual(response.statusCode, StatusCodes.NOT_FOUND);
  });

  await t.test('GET /:id rejects non-UUID ids', async () => {
    const response = await app.inject({ url: '/api/plants/not-a-uuid' });
    assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
  });

  let headers;
  t.beforeEach(async () => { headers = await authenticate(app, 'admin.user@test.com', 'test'); });

  await t.test('POST / creates a plant', async () => {
    const response = await app.inject({
      method: 'POST',
      headers,
      url: '/api/plants',
      payload: {
        plantName: 'Rosemary',
        latinName: 'Salvia rosmarinus',
        locations: 'Bed D',
        numberPlanted: 3,
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.CREATED);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.plantName, 'Rosemary');
    assert.strictEqual(data.locations, 'Bed D');
    assert.strictEqual(data.numberPlanted, 3);
    assert.deepStrictEqual(data.photos, []);

    const row = await prisma.plant.findUnique({ where: { id: data.id } });
    assert.ok(row);
    assert.strictEqual(row.plantName, 'Rosemary');
    assert.strictEqual(row.locations, 'Bed D');
  });

  await t.test('POST / rejects invalid plant bodies', async () => {
    const invalidPayloads = [
      {},
      { plantName: '   ' },
      { plantName: 'Rosemary', numberPlanted: -1 },
      { plantName: 'Rosemary', Unknown: true },
      { plantName: 'Rosemary', photos: [{ id: PLANT_ALPHA_ID }] },
      { plantName: 'Rosemary', photos: [{ upload: '../photo.jpg' }] },
      {
        plantName: 'Rosemary',
        photos: [
          { upload: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg' },
          { upload: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg' },
        ],
      },
    ];
    for (const payload of invalidPayloads) {
      const response = await app.inject({ method: 'POST', headers, url: '/api/plants', payload });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.ok(JSON.parse(response.payload).errors.length);
    }
  });

  await t.test('PATCH /:id updates locations and other fields', async () => {
    const response = await app.inject({
      method: 'PATCH',
      headers,
      url: `/api/plants/${PLANT_BETA_ID}`,
      payload: {
        locations: 'Bed A, Bed B',
        commonName: 'True Lavender',
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.id, PLANT_BETA_ID);
    assert.strictEqual(data.locations, 'Bed A, Bed B');
    assert.strictEqual(data.commonName, 'True Lavender');

    const row = await prisma.plant.findUnique({ where: { id: PLANT_BETA_ID } });
    assert.strictEqual(row.locations, 'Bed A, Bed B');
    assert.strictEqual(row.commonName, 'True Lavender');
  });

  await t.test('PATCH /:id clears nullable fields and rejects invalid bodies', async () => {
    const cleared = await app.inject({
      method: 'PATCH',
      headers,
      url: `/api/plants/${PLANT_BETA_ID}`,
      payload: { commonName: null, numberPlanted: null },
    });
    assert.strictEqual(cleared.statusCode, StatusCodes.OK);
    const row = await prisma.plant.findUnique({ where: { id: PLANT_BETA_ID } });
    assert.strictEqual(row.commonName, null);
    assert.strictEqual(row.numberPlanted, null);

    for (const payload of [
      {},
      { Unknown: true },
      { numberPlanted: -1 },
      { photos: [{ id: PLANT_ALPHA_ID }, { id: PLANT_ALPHA_ID }] },
    ]) {
      const response = await app.inject({
        method: 'PATCH',
        headers,
        url: `/api/plants/${PLANT_BETA_ID}`,
        payload,
      });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.ok(JSON.parse(response.payload).errors.length);
    }
  });

  await t.test('POST / attaches uploaded photos via setAsset', async () => {
    const filename = '56826175-033e-4a89-8d51-8d7f602e01d9.jpg';
    await upload([['640x480.jpg', filename]]);
    const response = await app.inject({
      method: 'POST',
      headers,
      url: '/api/plants',
      payload: {
        plantName: 'Photo Plant',
        photos: [{ upload: filename }],
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.CREATED);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.photos.length, 1);
    assert.match(data.photos[0].url, /^\/api\/assets\/plant_photos\/.+\/file\/56826175-033e-4a89-8d51-8d7f602e01d9\.jpg$/);

    const row = await prisma.plant.findUnique({
      where: { id: data.id },
      include: { photos: true },
    });
    assert.strictEqual(row.photos.length, 1);
    assert.strictEqual(row.photos[0].file, filename);
    assert.ok(await assetExists(path.join('plant_photos', row.photos[0].id, 'file', filename)));
  });

  await t.test('PATCH /:id attaches uploaded photos via setAsset', async () => {
    const filename = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg';
    await upload([['640x480.jpg', filename]]);
    const response = await app.inject({
      method: 'PATCH',
      headers,
      url: `/api/plants/${PLANT_ALPHA_ID}`,
      payload: {
        photos: [{ upload: filename }],
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.id, PLANT_ALPHA_ID);
    assert.strictEqual(data.photos.length, 1);
    assert.match(data.photos[0].url, new RegExp(`/file/${filename}$`));

    const row = await prisma.plant.findUnique({
      where: { id: PLANT_ALPHA_ID },
      include: { photos: true },
    });
    assert.strictEqual(row.photos.length, 1);
    assert.strictEqual(row.photos[0].file, filename);
    assert.ok(await assetExists(path.join('plant_photos', row.photos[0].id, 'file', filename)));
  });

  await t.test('PATCH /:id retains, adds, reorders, and removes photos', async () => {
    const first = '11111111-1111-4111-8111-111111111111.jpg';
    const second = '22222222-2222-4222-8222-222222222222.jpg';
    const third = '33333333-3333-4333-8333-333333333333.jpg';
    await upload([
      ['640x480.jpg', first],
      ['640x480.jpg', second],
      ['640x480.jpg', third],
    ]);
    const created = await app.inject({
      method: 'POST',
      headers,
      url: '/api/plants',
      payload: {
        plantName: 'Gallery Plant',
        photos: [{ upload: first }, { upload: second }],
      },
    });
    assert.strictEqual(created.statusCode, StatusCodes.CREATED);
    const original = JSON.parse(created.payload);

    const response = await app.inject({
      method: 'PATCH',
      headers,
      url: `/api/plants/${original.id}`,
      payload: {
        photos: [{ id: original.photos[1].id }, { upload: third }],
      },
    });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = JSON.parse(response.payload);
    assert.strictEqual(data.photos[0].id, original.photos[1].id);
    assert.notStrictEqual(data.photos[1].id, original.photos[0].id);
    assert.notStrictEqual(data.photos[1].id, original.photos[1].id);
    assert.match(data.photos[1].url, new RegExp(`/file/${third}$`));
    assert.strictEqual(await assetExists(path.join(
      'plant_photos', original.photos[0].id, 'file', first
    )), false);
    assert.ok(await assetExists(path.join(
      'plant_photos', original.photos[1].id, 'file', second
    )));

    const cleared = await app.inject({
      method: 'PATCH',
      headers,
      url: `/api/plants/${original.id}`,
      payload: { photos: [] },
    });
    assert.strictEqual(cleared.statusCode, StatusCodes.OK);
    assert.deepStrictEqual(JSON.parse(cleared.payload).photos, []);
  });

  await t.test('PATCH /:id rejects a photo owned by another plant', async () => {
    const photo = await prisma.plantPhoto.create({
      data: { plantId: PLANT_ALPHA_ID, file: 'owned.jpg', position: 0 },
    });
    const response = await app.inject({
      method: 'PATCH',
      headers,
      url: `/api/plants/${PLANT_BETA_ID}`,
      payload: { plantName: 'Changed', photos: [{ id: photo.id }] },
    });
    assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
    assert.deepStrictEqual(JSON.parse(response.payload).errors, [{
      path: 'photos',
      message: 'Photo does not belong to this plant',
    }]);
    const plant = await prisma.plant.findUniqueOrThrow({ where: { id: PLANT_BETA_ID } });
    assert.strictEqual(plant.plantName, 'Lavender');
  });

  const create = payload => app.inject({ method: 'POST', headers, url: '/api/plants', payload });
  const patch = (payload, id = PLANT_ALPHA_ID) => app.inject({ method: 'PATCH', headers, url: '/api/plants/' + id, payload });

  await t.test('both writes require an active admin before body validation', async () => {
    async function denied (headers, status) {
      for (const [method, url] of [['POST', '/api/plants'], ['PATCH', '/api/plants/' + PLANT_ALPHA_ID]]) {
        assert.strictEqual((await app.inject({ method, url, headers, payload: {} })).statusCode, status);
      }
    }
    await denied({}, 401);
    await denied(await authenticate(app, 'regular.user@test.com', 'test'), 403);
    for (const data of [{ banned: true }, { banned: false, emailVerified: false }]) {
      await prisma.user.update({ where: { email: 'admin.user@test.com' }, data });
      await denied(headers, 403);
    }
  });

  await t.test('a name alone creates a searchable record without garden or history links', async () => {
    const response = await create({ plantName: '  Yarrow  ' });
    assert.strictEqual(response.statusCode, 201);
    const { id } = response.json();
    const list = await app.inject({ url: '/api/admin/plants?search=Yarrow', headers });
    assert.deepStrictEqual(list.json().map(p => [p.id, p.plantName, p.gardenCount]), [[id, 'Yarrow', 0]]);
    const detail = (await app.inject({ url: '/api/admin/plants/' + id, headers })).json();
    assert.deepStrictEqual(detail.gardens, []);
    assert.strictEqual(detail.careInstructions, null);
    assert.strictEqual(detail.characteristics, null);
    assert.strictEqual(await prisma.maintenanceRecordPlant.count({ where: { plantId: id } }), 0);
    const duplicate = await create({ plantName: 'Yarrow' });
    assert.strictEqual(duplicate.statusCode, 201);
    assert.notStrictEqual(duplicate.json().id, id);
  });

  await t.test('reference text round trips through both details and writes, never lists', async () => {
    const fields = { commonName: 'Milfoil', latinName: 'Achillea', characteristics: 'White flowers\nFernlike foliage', careInstructions: 'Full sun\nWater sparingly' };
    const created = (await create({ plantName: 'Yarrow', ...fields })).json();
    const { id } = created;
    for (const key of Object.keys(fields)) assert.strictEqual(created[key], fields[key]);
    const updated = (await patch({ characteristics: '  Pink flowers\nFine foliage  ' }, id)).json();
    assert.strictEqual(updated.characteristics, 'Pink flowers\nFine foliage');
    assert.strictEqual(updated.careInstructions, fields.careInstructions);
    assert.deepStrictEqual((await app.inject('/api/plants/' + id)).json(), updated);
    const detail = (await app.inject({ url: '/api/admin/plants/' + id, headers })).json();
    assert.strictEqual(detail.characteristics, updated.characteristics);
    assert.strictEqual(detail.careInstructions, updated.careInstructions);
    for (const url of ['/api/plants', '/api/admin/plants']) {
      const row = (await app.inject({ url, headers })).json().find(p => p.id === id);
      assert.ok(!('characteristics' in row) && !('careInstructions' in row));
    }
    const cleared = (await patch({ commonName: null, latinName: null, characteristics: null, careInstructions: null }, id)).json();
    for (const key of Object.keys(fields)) assert.strictEqual(cleared[key], null);
  });

  await t.test('validates input, protected fields and the effective name of imported plants', async () => {
    for (const data of [
      { plantName: null }, { plantName: '  ' }, { plantName: 'a'.repeat(201) },
      { commonName: 'x\0y' }, { latinName: ' ' }, { careInstructions: 'x'.repeat(10001) },
      { characteristics: 'a\0' }, { id: PLANT_ALPHA_ID }, { plots: [] }, { airtableId: 'mine' },
      { numberPlanted: 2147483648 },
    ]) {
      assert.strictEqual((await create({ plantName: 'Rose', ...data })).statusCode, 422);
      assert.strictEqual((await patch(data)).statusCode, 422);
    }
    assert.strictEqual((await patch({ plantName: 'Rose' }, 'invalid')).statusCode, 422);
    assert.strictEqual((await patch({ plantName: 'Rose' }, randomUUID())).statusCode, 404);
    for (const plantName of ['  \t', null]) {
      await prisma.plant.update({ where: { id: PLANT_ALPHA_ID }, data: { plantName } });
      const invalid = await patch({ photos: [] });
      assert.strictEqual(invalid.statusCode, 422);
      assert.deepStrictEqual(invalid.json().errors, [{ path: 'plantName', message: 'Enter a plant name.' }]);
      assert.strictEqual((await patch({ plantName: ' Poppy ' })).json().plantName, 'Poppy');
    }
  });

  await t.test('correcting shared details preserves identity, garden inventory, observations, and recorded care', async () => {
    const id = PLANT_ALPHA_ID;
    const gardens = await prisma.plot.findMany({ take: 2 });
    await prisma.plotPlant.createMany({
      data: gardens.map(({ id: plotId }, i) => ({
        plotId, plantId: id, state: i ? 'planned' : 'current', quantity: i + 1, notes: 'By the gate',
      }))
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
    assert.strictEqual((await patch(changes)).statusCode, 200);
    const after = await snapshot();
    assert.deepStrictEqual(after, { ...before, ...changes, updatedAt: after.updatedAt });
    assert.strictEqual(await prisma.plant.count(), count);
  });

  await t.test('photo failures preserve the original gallery and staged uploads for retry', async (t) => {
    const [first, second, third] = Array.from({ length: 3 }, () => randomUUID() + '.jpg');
    await upload([first, second, third].map(file => ['640x480.jpg', file]));
    const plant = (await create({ plantName: 'Original', photos: [{ upload: first }] })).json();
    const originalKey = 'plant_photos/' + plant.photos[0].id + '/file/' + first;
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
    assert.strictEqual(response.statusCode, 422);
    assert.strictEqual(response.json().errors[0].path, 'photos');
    assert.deepStrictEqual((await app.inject('/api/plants/' + plant.id)).json(), plant);
    assert.strictEqual(targets.length, 2);
    for (const key of targets) assert.strictEqual(await assetExists(key), false);
    for (const key of [originalKey, '_uploads/' + second, '_uploads/' + third]) assert.ok(await assetExists(key));
    failure.mock.restore();
    const saved = await patch({ photos }, plant.id);
    assert.strictEqual(saved.statusCode, 200);
    assert.ok((await prisma.plant.findUniqueOrThrow({ where })).updatedAt > before.updatedAt);
    for (const key of [originalKey, '_uploads/' + second, '_uploads/' + third]) assert.strictEqual(await assetExists(key), false);
    t.mock.method(s3, 'deleteObject', async () => { throw new Error('Storage unavailable'); });
    const cleared = await patch({ photos: [] }, plant.id);
    assert.strictEqual(cleared.statusCode, 200);
    assert.deepStrictEqual(cleared.json().photos, []);
  });

  await t.test('retains gallery objects until commit and preserves copies when the outcome is uncertain', async (t) => {
    const old = randomUUID() + '.jpg';
    const replacement = randomUUID() + '.jpg';
    await upload([['640x480.jpg', old], ['640x480.jpg', replacement]]);
    const plant = (await create({ plantName: 'Rose', photos: [{ upload: old }] })).json();
    const originalKey = 'plant_photos/' + plant.photos[0].id + '/file/' + old;
    const staged = '_uploads/' + replacement;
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
    assert.strictEqual(await assetExists(copy.mock.calls[0].arguments[1]), false);
    assert.deepStrictEqual((await app.inject('/api/plants/' + plant.id)).json(), plant);

    const lostAcknowledgment = {
      $transaction: async callback => {
        await prisma.$transaction(callback);
        throw new Error('Lost acknowledgment');
      },
    };
    await assert.rejects(savePlant(lostAcknowledgment, log, body, plant.id), /Lost acknowledgment/);
    const saved = (await app.inject('/api/plants/' + plant.id)).json();
    assert.ok(saved.photos[0].url.endsWith(replacement));
    assert.ok(await assetExists('plant_photos/' + saved.photos[0].id + '/file/' + replacement));
    assert.ok(await assetExists(staged));
    assert.strictEqual(log.warn.mock.callCount(), 1);
  });

  await t.test('OpenAPI distinguishes detail and list contracts and documents protected writes', () => {
    const { paths } = app.swagger();
    const schema = (route, status = 200) => route.responses[status].content['application/json'].schema;
    const create = paths['/api/plants/'].post;
    const detail = paths['/api/plants/{id}'];
    for (const route of [create, detail.patch]) {
      for (const code of [401, 403, 422]) assert.ok(route.responses[code]);
    }
    assert.deepStrictEqual(create.requestBody.content['application/json'].schema.required, ['plantName']);
    for (const key of ['characteristics', 'careInstructions']) {
      for (const item of [schema(create, 201), schema(detail.get), schema(detail.patch), schema(paths['/api/admin/plants/{id}'].get)]) {
        assert.ok(item.properties[key]);
      }
      for (const url of ['/api/plants/', '/api/admin/plants/']) assert.ok(!schema(paths[url].get).items.properties[key]);
    }
  });
});
