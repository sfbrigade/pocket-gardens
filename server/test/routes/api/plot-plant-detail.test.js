import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authenticate, build } from '#test/helper.js';

const plotId = '11111111-1111-4111-8111-111111111111';
const plantId = 'a2222222-2222-4222-8222-222222222222';
const poppy = 'a1111111-1111-4111-8111-111111111111';

test('public garden planting details', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  const get = (garden = plotId, plant = plantId, headers) => app.inject({ url: `/api/plots/${garden}/plants/${plant}`, headers });
  const add = (data = {}) => prisma.plotPlant.create({ data: { plotId, plantId, state: 'current', ...data } });

  await t.test('returns only public garden, inventory and library fields via UUID and Display ID', async t => {
    // Restore Date before build(t)'s afterEach signs S3 cleanup requests.
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T07:59:59Z') });
    try {
      await add({ quantity: 0, state: 'planned', notes: 'Near the gate' });
      await prisma.plot.update({ where: { id: plotId }, data: { gardenCareNote: 'Water twice weekly', staffPermissionNotes: 'Private', streetCityAddress: '100 Test St, SF' } });
      await prisma.plant.update({ where: { id: plantId }, data: { characteristics: 'Fragrant', careInstructions: 'Full sun' } });
      await prisma.plantPhoto.create({ data: { plantId, position: 0, file: null } });
      await prisma.plantPhoto.create({ data: { plantId, position: 2, file: 'second.jpg' } });
      const photo = await prisma.plantPhoto.create({ data: { plantId, position: 1, file: 'first.jpg' } });
      const response = await get('pg-0001');
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(response.json(), {
        today: '2026-12-21',
        garden: { id: plotId, displayId: 'PG-0001', name: 'Alpha Garden', stage: 'active', address: '100 Test St, SF', gardenCareNote: 'Water twice weekly' },
        planting: { plantId, quantity: 0, notes: 'Near the gate', state: 'planned' },
        plant: {
          id: plantId,
          plantName: 'Lavender',
          commonName: 'English Lavender',
          latinName: 'Lavandula angustifolia',
          characteristics: 'Fragrant',
          careInstructions: 'Full sun',
          photo: { id: photo.id, url: `/api/assets/plant_photos/${photo.id}/file/first.jpg` },
        },
        lastRecordedPlantingDate: null,
        otherGardens: [],
      });
      assert.deepEqual((await get()).json(), response.json());
      assert.equal((await get('recPlotAlpha')).statusCode, 404);
      assert.equal((await app.inject({ url: response.json().plant.photo.url })).statusCode, 302);
    } finally {
      t.mock.timers.reset();
    }
  });

  await t.test('lists only other non-archived current records, including unknown quantities and stages', async () => {
    await add();
    const duplicate = await prisma.plant.create({ data: { plantName: 'Lavender', airtableId: 'another' } });
    const archived = await prisma.plot.create({ data: { stage: 'archived' } });
    await add({ plotId: archived.id, quantity: 1 });
    for (const [name, stage, quantity, state, id] of [
      ['Z', null, null], ['A', 'paused', 2], ['None', 'active', 0],
      ['Plan', 'preparing', 3, 'planned'], ['Different', 'active', 1, 'current', duplicate.id],
    ]) {
      const garden = await prisma.plot.create({ data: { name, stage } });
      await add({ plotId: garden.id, quantity, state: state ?? 'current', plantId: id ?? plantId });
    }
    const data = (await get()).json();
    assert.equal(data.planting.quantity, null);
    assert.equal(data.plant.photo, null);
    assert.deepEqual(data.otherGardens.map(({ name, displayId }) => [name, displayId]), [
      ['A', 'PG-0006'], ['Z', 'PG-0005'],
    ]);
    assert.equal((await get(archived.id)).statusCode, 404);
    assert.equal((await get(archived.id, plantId, await authenticate(app, 'regular.user@test.com'))).statusCode, 200);
  });

  await t.test('only public, dated Planted visits linking this plant count, including after edits and deletion', async t => {
    await add({ quantity: 3 });
    const visit = (airtableId, date, fields = {}) => prisma.maintenanceRecord.create({
      data: {
        airtableId,
        plotId,
        activity: ['Planted'],
        date: date && new Date(date),
        plants: { create: { plantId, slot: 1 } },
        ...fields,
      },
    });
    await visit('early', '2023-01-01', { activity: ['Watered', 'Planted'] });
    const latest = await visit('latest', '2023-02-01');
    await visit('watered', '2023-03-01', { activity: ['Watered'] });
    await visit('missing', null);
    await visit('other plot', '2023-03-01', { plotId: '22222222-2222-4222-8222-222222222222' });
    await visit('other plant', '2023-03-01', { plants: { create: { plantId: poppy, slot: 1 } } });
    await visit('damage', '2023-03-01', { observations: ['Vandalism'] });
    await visit('loss', '2023-03-01', { observations: ['Plants look dry', 'Plants taken or damaged by someone'] });
    const admin = await authenticate(app, 'admin.user@test.com');
    assert.equal((await get()).json().lastRecordedPlantingDate, '2023-02-01');
    assert.equal((await get(plotId, plantId, admin)).json().lastRecordedPlantingDate, '2023-02-01');
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-22T07:59:59Z') });
    try {
      await visit('future', '2026-12-22');
      await prisma.maintenanceRecord.update({ where: { id: latest.id }, data: { date: new Date('2026-12-21T23:59:59Z') } });
      assert.equal((await get()).json().lastRecordedPlantingDate, '2026-12-21');
      await prisma.maintenanceRecord.update({ where: { id: latest.id }, data: { deletedAt: new Date() } });
      const data = (await get()).json();
      assert.equal(data.lastRecordedPlantingDate, '2023-01-01');
      assert.equal(data.planting.quantity, 3);
    } finally {
      t.mock.timers.reset();
    }
  });
});
