import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import Base from '#models/base.js';
import { derivePersonDisplayName } from '#models/person.js';
import { assertPlantsExist } from '#models/plant.js';
import { PlotPlantsInputSchema } from '#models/plot-plant.js';
import { MaintenanceRecordCreateSchema, MaintenanceRecordUpdateSchema } from '#models/maintenance-record.js';

test('assertPlantsExist deduplicates ids, skips when empty and throws ValidationError for missing plants', async () => {
  let queried;
  const tx = {
    plant: {
      async count ({ where }) {
        queried = where.id.in;
        return where.id.in.filter((id) => id === 'known').length;
      },
    },
  };
  await assertPlantsExist(tx, [{ newPlant: { plantName: 'Yarrow' } }], 'Plant not found');
  assert.equal(queried, undefined);
  await assertPlantsExist(tx, [{ plantId: 'known' }, { plantId: 'known' }], 'Plant not found');
  assert.deepEqual(queried, ['known']);
  await assert.rejects(
    assertPlantsExist(tx, [{ plantId: 'known' }, { plantId: 'missing' }], 'Plant not found'),
    { name: 'ValidationError', path: 'plants', message: 'Plant not found' }
  );
});

test('duplicate plant selections use normalized names and report the repeated entry', () => {
  const entries = [
    { newPlant: { plantName: ' Yarrow ', commonName: 'Milfoil' }, quantity: 1 },
    { newPlant: { commonName: 'Milfoil', plantName: 'Yarrow' }, quantity: 2 },
  ];
  for (const [schema, message] of [
    [PlotPlantsInputSchema, 'This plant is already in the plot'],
    [MaintenanceRecordCreateSchema.shape.plants, 'Duplicate plant'],
    [MaintenanceRecordUpdateSchema.shape.plants, 'Duplicate plant'],
  ]) {
    const result = schema.safeParse(entries);
    assert.deepEqual(result.error.issues, [{ code: 'custom', path: [1], message }]);
  }
});

test('database-backed model fields are visible to response validation', () => {
  const model = new Base({ email: 'email' }, { email: 'test@example.com' });
  assert.deepEqual(z.object({ email: z.string() }).parse(model), { email: 'test@example.com' });
});

test('derivePersonDisplayName joins trimmed name parts with optional fallback', () => {
  assert.equal(derivePersonDisplayName({ firstName: 'Alice', lastName: 'Smith' }), 'Alice Smith');
  assert.equal(derivePersonDisplayName({ firstName: ' Alice ', lastName: null }), 'Alice');
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: 'Smith' }), 'Smith');
  assert.equal(derivePersonDisplayName({ firstName: '  ', lastName: '' }), null);
  assert.equal(derivePersonDisplayName({ firstName: null, lastName: null }, 'Volunteer'), 'Volunteer');
  assert.equal(derivePersonDisplayName(null, 'Contributor'), 'Contributor');
});
