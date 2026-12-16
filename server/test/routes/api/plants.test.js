import { test } from 'node:test';
import * as assert from 'node:assert';
import { StatusCodes } from 'http-status-codes';

import { build } from '#test/helper.js';

const PLANT_ALPHA_ID = 'a1111111-1111-4111-8111-111111111111';

test('/api/plants', async (t) => {
  const app = await build(t);
  const { prisma } = app;

  await t.test('GET / returns all plants without long reference text', async () => {
    await prisma.plant.update({
      where: { id: PLANT_ALPHA_ID },
      data: { characteristics: 'Orange petals', careInstructions: 'Full sun' },
    });
    const response = await app.inject({ url: '/api/plants' });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = response.json();
    assert.strictEqual(data.length, 3);
    assert.strictEqual(data[0].id, PLANT_ALPHA_ID);
    assert.strictEqual(data[0].plantName, 'California Poppy');
    assert.strictEqual('characteristics' in data[0], false);
    assert.strictEqual('careInstructions' in data[0], false);
  });

  await t.test('GET / paginates with X-Next-Offset', async () => {
    const response = await app.inject({
      url: '/api/plants?pageSize=1',
    });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = response.json();
    assert.strictEqual(data.length, 1);
    assert.ok(response.headers['x-next-offset']);

    const page2 = await app.inject({
      url: `/api/plants?pageSize=1&offset=${response.headers['x-next-offset']}`,
    });
    const data2 = page2.json();
    assert.strictEqual(data2.length, 1);
    assert.notStrictEqual(data2[0].id, data[0].id);
  });

  await t.test('GET / rejects invalid pagination', async () => {
    for (const query of ['pageSize=1.5', 'pageSize=-1', 'offset=-1', 'offset=nope', 'offset=2147483648']) {
      const response = await app.inject({ url: `/api/plants?${query}` });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY, `Expected 422 for ${query}`);
      assert.ok(response.json().errors.length);
    }
  });

  await t.test('GET / rejects NUL bytes anywhere in the search text', async () => {
    for (const search of ['%00', 'Poppy%00flower']) {
      const response = await app.inject({ url: `/api/plants?search=${search}` });
      assert.strictEqual(response.statusCode, StatusCodes.UNPROCESSABLE_ENTITY);
      assert.ok(response.json().errors.some(error => error.message === 'Invalid search text'));
    }
  });

  await t.test('GET / accepts the maximum offset without advertising an unreachable page', async () => {
    const boundary = await app.inject({ url: '/api/plants?offset=2147483647&pageSize=1' });
    assert.strictEqual(boundary.statusCode, StatusCodes.OK);
    assert.deepStrictEqual(boundary.json(), []);
    assert.strictEqual(boundary.headers['x-next-offset'], undefined);
  });

  await t.test('GET / finds plants by name', async () => {
    const search = await app.inject({ url: '/api/plants?search=Poppy' });
    assert.strictEqual(search.statusCode, StatusCodes.OK);
    const data = search.json();
    assert.strictEqual(data.length, 1);
    assert.strictEqual(data[0].id, PLANT_ALPHA_ID);
  });

  await t.test('GET /:id returns a plant with reference fields and ordered photos', async () => {
    await prisma.plant.update({
      where: { id: PLANT_ALPHA_ID },
      data: { characteristics: 'Orange petals\nFernlike leaves', careInstructions: 'Full sun' },
    });
    const photo = await prisma.plantPhoto.create({
      data: {
        plantId: PLANT_ALPHA_ID,
        file: 'a.jpg',
        position: 0,
      },
    });
    const response = await app.inject({ url: `/api/plants/${PLANT_ALPHA_ID}` });
    assert.strictEqual(response.statusCode, StatusCodes.OK);
    const data = response.json();
    assert.strictEqual(data.id, PLANT_ALPHA_ID);
    assert.strictEqual(data.plantName, 'California Poppy');
    assert.strictEqual(data.characteristics, 'Orange petals\nFernlike leaves');
    assert.strictEqual(data.careInstructions, 'Full sun');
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

  await t.test('public /api/plants endpoints are read-only', async () => {
    const post = await app.inject({ method: 'POST', url: '/api/plants', payload: { plantName: 'Rose' } });
    assert.strictEqual(post.statusCode, StatusCodes.NOT_FOUND);
    const patch = await app.inject({ method: 'PATCH', url: `/api/plants/${PLANT_ALPHA_ID}`, payload: { plantName: 'Rose' } });
    assert.strictEqual(patch.statusCode, StatusCodes.NOT_FOUND);

    const { paths } = app.swagger();
    assert.strictEqual(paths['/api/plants/'].post, undefined);
    assert.strictEqual(paths['/api/plants/{id}'].patch, undefined);
  });
});
