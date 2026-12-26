import assert from 'node:assert/strict';
import { test } from 'node:test';

import { archivedMessage } from '#lib/plot-lifecycle.js';
import { formatDisplayId } from '#lib/plot-display-id.js';
import { MAX_PLANT_NOTES_LENGTH, MAX_PLANT_QUANTITY } from '#models/plot-plant.js';
import { authenticate, build } from '#test/helper.js';

const plotId = '11111111-1111-4111-8111-111111111111';
const otherPlotId = '33333333-3333-4333-8333-333333333333';
const poppy = 'a1111111-1111-4111-8111-111111111111';
const lavender = 'a2222222-2222-4222-8222-222222222222';
const sage = 'a3333333-3333-4333-8333-333333333333';

test('staff garden plant inventory corrections', async (t) => {
  const app = await build(t);
  const { prisma } = app;
  let adminHeaders;

  t.beforeEach(async () => {
    adminHeaders = await authenticate(app, 'admin.user@test.com');
  });

  const patch = (id, payload, headers = adminHeaders) => app.inject({
    method: 'PATCH',
    url: `/api/plots/${id}/plants`,
    headers,
    payload,
  });

  await t.test('requires an active admin account and sets private no-store cache headers', async () => {
    const payload = { additions: [{ plantId: lavender, quantity: 3 }] };
    assert.equal((await patch(plotId, payload, {})).statusCode, 401);

    const regularHeaders = await authenticate(app, 'regular.user@test.com');
    assert.equal((await patch(plotId, payload, regularHeaders)).statusCode, 403);

    const response = await patch(plotId, payload);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers['cache-control'], 'private, no-store');
    assert.equal((await patch('00000000-0000-4000-8000-000000000000', payload)).statusCode, 404);
  });

  await t.test('updates multiple entries, preserves unknown quantities, leaves history intact, and resolves Display IDs', async () => {
    await prisma.plotPlant.createMany({
      data: [
        { plotId, plantId: poppy, quantity: null, notes: null, state: 'current' },
        { plotId, plantId: lavender, quantity: 2, notes: 'Dry border', state: 'planned' },
      ],
    });
    const extraPlant = await prisma.plant.create({ data: { airtableId: 'extra_untouched', plantName: 'Yarrow' } });
    await prisma.plotPlant.create({
      data: { plotId, plantId: extraPlant.id, quantity: null, notes: 'Leave untouched', state: 'current' },
    });
    await prisma.plotPlant.createMany({
      data: [
        { plotId: otherPlotId, plantId: lavender, quantity: 1, state: 'current' },
        { plotId: otherPlotId, plantId: sage, quantity: 1, state: 'current' },
      ],
    });

    await prisma.maintenanceRecord.create({
      data: {
        airtableId: 'planting-visit',
        plotId,
        activity: ['Planted'],
        date: new Date('2025-01-01'),
        plants: { create: { plantId: lavender, slot: 1, quantity: 2 } },
      },
    });
    const history = () => prisma.maintenanceRecord.findMany({
      where: { plotId }, orderBy: { id: 'asc' }, include: { plants: { orderBy: { id: 'asc' } } },
    });
    const visitsBefore = await history();
    const stageChangesBefore = await prisma.plotStageChange.count();

    const plotRow = await prisma.plot.findUnique({ where: { id: plotId }, select: { displayNumber: true } });
    const displayId = formatDisplayId(plotRow.displayNumber).toLowerCase();

    const response = await patch(displayId, {
      updates: [
        {
          plantId: poppy,
          expectedValues: { quantity: null },
          changes: { quantity: 5 },
        },
        {
          plantId: lavender,
          expectedValues: { quantity: 2, notes: 'Dry border', state: 'planned' },
          changes: { quantity: 0, notes: '', state: 'current' },
        },
      ],
      additions: [
        { plantId: sage, quantity: null, notes: 'By the curb' },
      ],
    });
    assert.equal(response.statusCode, 200, response.body);

    const updated = response.json();
    assert.equal(updated.id, plotId);
    assert.equal(updated.displayId, formatDisplayId(plotRow.displayNumber));
    const byId = new Map(updated.plants.map(plant => [plant.plantId, plant]));
    assert.equal(byId.get(poppy).quantity, 5);
    assert.equal(byId.get(lavender).quantity, 0);
    assert.equal(byId.get(lavender).notes, null);
    assert.equal(byId.get(lavender).state, 'current');
    assert.equal(byId.get(sage).quantity, null);
    assert.equal(byId.get(sage).notes, 'By the curb');
    assert.equal(byId.get(sage).state, 'current');
    assert.equal(byId.get(extraPlant.id).quantity, null);
    assert.equal(byId.get(extraPlant.id).notes, 'Leave untouched');

    const clearResponse = await patch(plotId, {
      updates: [{ plantId: poppy, expectedValues: { quantity: 5 }, changes: { quantity: null } }],
    });
    assert.equal(clearResponse.statusCode, 200, clearResponse.body);
    assert.equal(clearResponse.json().plants.find(p => p.plantId === poppy).quantity, null);

    assert.deepEqual(await history(), visitsBefore);
    assert.equal(await prisma.plotStageChange.count(), stageChangesBefore);

    const otherSage = await app.inject({ url: `/api/plots/${otherPlotId}/plants/${sage}` });
    assert.equal(otherSage.statusCode, 200);
    assert.deepEqual(otherSage.json().otherGardens.map(g => g.id), [plotId]);

    const otherLavender = await app.inject({ url: `/api/plots/${otherPlotId}/plants/${lavender}` });
    assert.equal(otherLavender.statusCode, 200);
    assert.deepEqual(otherLavender.json().otherGardens, []);
  });

  await t.test('allows concurrent edits to different plants or different fields, and rejects same-field conflicts with rollback', async () => {
    await prisma.plotPlant.createMany({
      data: [
        { plotId, plantId: poppy, quantity: 3, notes: 'Original note', state: 'current' },
        { plotId, plantId: lavender, quantity: null, notes: null, state: 'current' },
      ],
    });

    const results = await Promise.all([
      { plantId: poppy.toUpperCase(), expectedValues: { quantity: 3 }, changes: { quantity: 6 } },
      { plantId: lavender, expectedValues: { quantity: null }, changes: { quantity: 2 } },
      { plantId: poppy, expectedValues: { notes: 'Original note' }, changes: { notes: 'Sunny corner' } },
    ].map(update => patch(plotId, { updates: [update] })));
    for (const response of results) assert.equal(response.statusCode, 200, response.body);

    const conflict = await patch(plotId, {
      updates: [
        { plantId: lavender, expectedValues: { quantity: 2 }, changes: { quantity: 9 } },
        { plantId: poppy, expectedValues: { quantity: 3 }, changes: { quantity: 10 } },
      ],
      additions: [{ plantId: sage, quantity: 1 }],
    });
    assert.equal(conflict.statusCode, 409);
    assert.equal(conflict.json().code, 'CONFLICT');

    const rows = await prisma.plotPlant.findMany({ where: { plotId } });
    assert.equal(rows.length, 2);
    assert.equal(rows.find(r => r.plantId === lavender).quantity, 2);
    assert.equal(rows.find(r => r.plantId === poppy).quantity, 6);
    assert.equal(rows.find(r => r.plantId === poppy).notes, 'Sunny corner');

    const dupAdd = await patch(plotId, { additions: [{ plantId: lavender.toUpperCase(), quantity: 1 }] });
    assert.equal(dupAdd.statusCode, 409);
    assert.equal(dupAdd.json().code, 'CONFLICT');
  });

  await t.test('guards inline newPlant creation against duplicate library entries on lost-response retry', async () => {
    await prisma.plotPlant.create({ data: { plotId, plantId: poppy, quantity: 2, state: 'current' } });
    const plantsBefore = await prisma.plant.count();

    const payload = {
      expectedPlantIds: [poppy],
      additions: [{ newPlant: { plantName: 'Sticky Monkeyflower', latinName: 'Diplacus aurantiacus' }, quantity: 3 }],
    };

    const attempts = await Promise.all([patch(plotId, payload), patch(plotId, payload)]);
    const [first, retry] = attempts.sort((a, b) => a.statusCode - b.statusCode);
    assert.equal(first.statusCode, 200, first.body);
    const created = first.json().plants.find(p => p.plantName === 'Sticky Monkeyflower');
    assert.ok(created);
    assert.equal(created.quantity, 3);
    assert.equal(created.state, 'current');

    assert.equal(retry.statusCode, 409);
    assert.equal(retry.json().code, 'CONFLICT');
    assert.equal(await prisma.plant.count(), plantsBefore + 1);
  });

  await t.test('rolls back the entire batch when one entry is invalid', async () => {
    await prisma.plotPlant.create({ data: { plotId, plantId: poppy, quantity: 1, state: 'current' } });
    const plantsBefore = await prisma.plant.count();

    const response = await patch(plotId, {
      expectedPlantIds: [poppy],
      updates: [{ plantId: poppy, expectedValues: { quantity: 1 }, changes: { quantity: 8 } }],
      additions: [
        { newPlant: { plantName: 'Should Roll Back' }, quantity: 2 },
        { plantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', quantity: 1 },
      ],
    });
    assert.equal(response.statusCode, 422);
    assert.equal(await prisma.plant.count(), plantsBefore);
    const row = await prisma.plotPlant.findUnique({ where: { plotId_plantId: { plotId, plantId: poppy } } });
    assert.equal(row.quantity, 1);
  });

  await t.test('preserves unknown quantity when editing notes, and allows quantity edits when imported note exceeds max length', async () => {
    const longNote = 'x'.repeat(MAX_PLANT_NOTES_LENGTH + 250);
    await prisma.plotPlant.createMany({
      data: [
        { plotId, plantId: poppy, quantity: null, notes: null, state: 'current' },
        { plotId, plantId: lavender, quantity: 2, notes: longNote, state: 'current' },
      ],
    });

    const response = await patch(plotId, {
      updates: [
        { plantId: poppy, expectedValues: { notes: null }, changes: { notes: 'Water deeply in summer' } },
        { plantId: lavender, expectedValues: { quantity: 2 }, changes: { quantity: 4 } },
      ],
    });
    assert.equal(response.statusCode, 200, response.body);

    const poppyRow = await prisma.plotPlant.findUnique({ where: { plotId_plantId: { plotId, plantId: poppy } } });
    assert.equal(poppyRow.quantity, null);
    assert.equal(poppyRow.notes, 'Water deeply in summer');

    const lavenderRow = await prisma.plotPlant.findUnique({ where: { plotId_plantId: { plotId, plantId: lavender } } });
    assert.equal(lavenderRow.quantity, 4);
    assert.equal(lavenderRow.notes, longNote);
  });

  await t.test('rejects inventory edits on archived gardens with 409 ARCHIVED', async () => {
    await prisma.plotPlant.create({ data: { plotId, plantId: poppy, quantity: 2, state: 'current' } });
    await prisma.plot.update({ where: { id: plotId }, data: { stage: 'archived' } });

    const response = await patch(plotId, {
      updates: [{ plantId: poppy, expectedValues: { quantity: 2 }, changes: { quantity: 5 } }],
    });
    assert.equal(response.statusCode, 409);
    assert.deepEqual(response.json(), { code: 'ARCHIVED', message: archivedMessage });
    const row = await prisma.plotPlant.findUnique({ where: { plotId_plantId: { plotId, plantId: poppy } } });
    assert.equal(row.quantity, 2);
  });

  await t.test('enforces stage rules for potential, preparing, paused, and unrecorded stages', async () => {
    const potentialPlot = await prisma.plot.create({ data: { name: 'Potential Plot', stage: 'potential' } });
    await prisma.plotPlant.create({ data: { plotId: potentialPlot.id, plantId: poppy, quantity: 1, state: 'planned' } });
    assert.equal((await patch(potentialPlot.id, {
      updates: [{ plantId: poppy, expectedValues: { quantity: 1 }, changes: { quantity: 3 } }],
    })).statusCode, 200);
    assert.equal((await patch(potentialPlot.id, { additions: [{ plantId: lavender, state: 'planned' }] })).statusCode, 422);

    const preparingPlot = await prisma.plot.create({ data: { name: 'Preparing Plot', stage: 'preparing' } });
    const prepAdd = await patch(preparingPlot.id, { additions: [{ plantId: lavender }] });
    assert.equal(prepAdd.statusCode, 200);
    assert.equal(prepAdd.json().plants[0].state, 'planned');

    for (const stage of ['paused', null]) {
      const garden = await prisma.plot.create({ data: { name: `Stage ${stage}`, stage } });
      assert.equal((await patch(garden.id, { additions: [{ plantId: lavender }] })).statusCode, 422);
      const stale = await patch(garden.id, { expectedStage: 'active', additions: [{ plantId: lavender, state: 'current' }] });
      assert.equal(stale.statusCode, 409);
      const explicit = await patch(garden.id, { additions: [{ plantId: lavender, state: 'planned', quantity: 2 }] });
      assert.equal(explicit.statusCode, 200);
      assert.equal(explicit.json().plants[0].state, 'planned');
    }
  });

  await t.test('rejects invalid patch payloads with 422', async () => {
    for (const payload of [
      {},
      { additions: [{ plantId: poppy }, { plantId: poppy.toUpperCase() }] },
      { additions: [{ newPlant: { plantName: 'Sage\0' } }], expectedPlantIds: [] },
      { expectedPlantIds: [poppy, poppy.toUpperCase()], additions: [{ plantId: sage }] },
      { updates: [{ plantId: poppy, expectedValues: {}, changes: {} }] },
      { updates: [{ plantId: poppy, expectedValues: { quantity: 1 }, changes: { notes: 'mismatch' } }] },
      { updates: [{ plantId: poppy, expectedValues: { quantity: 1 }, changes: { quantity: -1 } }] },
      { updates: [{ plantId: poppy, expectedValues: { quantity: 1 }, changes: { quantity: 1.5 } }] },
      { updates: [{ plantId: poppy, expectedValues: { quantity: 1 }, changes: { quantity: MAX_PLANT_QUANTITY + 1 } }] },
      { updates: [{ plantId: poppy, expectedValues: { notes: null }, changes: { notes: 'a'.repeat(MAX_PLANT_NOTES_LENGTH + 1) } }] },
      {
        updates: [
          { plantId: poppy, expectedValues: { quantity: 1 }, changes: { quantity: 2 } },
          { plantId: poppy, expectedValues: { notes: null }, changes: { notes: 'dup' } },
        ],
      },
      {
        updates: [{ plantId: poppy, expectedValues: { quantity: 1 }, changes: { quantity: 2 } }],
        additions: [{ plantId: poppy, quantity: 3 }],
      },
      { additions: [{ newPlant: { plantName: 'Missing expectedPlantIds' } }] },
      { additions: [{ plantId: poppy }, { plantId: poppy }] },
      { additions: [{ plantId: poppy }], extraField: true },
    ]) {
      const response = await patch(plotId, payload);
      assert.equal(response.statusCode, 422, JSON.stringify(payload));
      assert.ok(response.json().errors.length);
    }
  });
});
