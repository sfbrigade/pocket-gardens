import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StatusCodes } from 'http-status-codes';

import { authenticate, build } from '#test/helper.js';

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

  await t.test('access control requires an active administrator', async () => {
    const userHeaders = await authenticate(app, 'regular.user@test.com', 'test');

    for (const url of ['/api/admin/plants', `/api/admin/plants/${PLANT_ALPHA_ID}`]) {
      const unauth = await app.inject({ url });
      assert.equal(unauth.statusCode, StatusCodes.UNAUTHORIZED, url);

      const nonAdmin = await app.inject({ url, headers: userHeaders });
      assert.equal(nonAdmin.statusCode, StatusCodes.FORBIDDEN, url);
    }

    await prisma.user.update({
      where: { email: 'admin.user@test.com' },
      data: { banned: true },
    });
    for (const url of ['/api/admin/plants', `/api/admin/plants/${PLANT_ALPHA_ID}`]) {
      const banned = await app.inject({ url, headers: adminHeaders });
      assert.equal(banned.statusCode, StatusCodes.FORBIDDEN, `banned ${url}`);
    }

    await prisma.user.update({
      where: { email: 'admin.user@test.com' },
      data: { banned: false, emailVerified: false },
    });
    for (const url of ['/api/admin/plants', `/api/admin/plants/${PLANT_ALPHA_ID}`]) {
      const unverified = await app.inject({ url, headers: adminHeaders });
      assert.equal(unverified.statusCode, StatusCodes.FORBIDDEN, `unverified ${url}`);
    }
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
        plotId: alphaPlot.airtableId,
        name: 'Alpha Garden',
        streetAddress: '100 Test St',
        stage: 'active',
        state: 'current',
      },
      {
        plotId: betaPlot.airtableId,
        name: 'Beta Garden',
        streetAddress: betaPlot.streetAddress ?? betaPlot.streetCityAddress ?? null,
        stage: betaPlot.stage,
        state: 'planned',
      },
      {
        plotId: 'recUnnamedPlot',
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
});
