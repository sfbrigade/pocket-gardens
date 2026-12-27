import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canAddPlantsForStage,
  createInventoryState,
  defaultAdditionStateForStage,
  diffInventory,
  hasInventoryChanges,
  MAX_PLANT_NOTES_LENGTH,
  quantityStatusLabel,
  requiresExplicitAdditionState,
  stepQuantityInput,
  validateInventory,
} from '../src/Plots/plot-plants-edit.js';

const poppyId = 'a1111111-1111-4111-8111-111111111111';
const lavenderId = 'a2222222-2222-4222-8222-222222222222';
const sageId = 'a3333333-3333-4333-8333-333333333333';

const baseline = [
  { plantId: lavenderId, plantName: 'Lavender', latinName: 'Lavandula angustifolia', quantity: null, notes: null, state: 'planned' },
  { plantId: poppyId, plantName: 'California Poppy', latinName: null, quantity: 3, notes: 'Dry spot', state: 'current' },
];

test('sorts current plants before planned and preserves untouched unknown quantities in diffs', () => {
  const state = createInventoryState(baseline);
  assert.deepEqual(state.existing.map(row => row.plantId), [poppyId, lavenderId]);
  assert.equal(state.existing[1].quantityInput, '');
  assert.equal(hasInventoryChanges(state, baseline), false);

  state.existing[0].quantityInput = '5';
  assert.equal(hasInventoryChanges(state, baseline), true);
  const diff = diffInventory(state, baseline);
  assert.deepEqual(diff, {
    updates: [{ plantId: poppyId, expectedValues: { quantity: 3 }, changes: { quantity: 5 } }],
  });

  state.existing[1].notes = 'Needs full sun';
  const notesDiff = diffInventory(state, baseline);
  assert.deepEqual(notesDiff.updates[1], {
    plantId: lavenderId,
    expectedValues: { notes: null },
    changes: { notes: 'Needs full sun' },
  });

  state.existing[0].quantityInput = '';
  const clearDiff = diffInventory(state, baseline);
  assert.deepEqual(clearDiff.updates[0], {
    plantId: poppyId,
    expectedValues: { quantity: 3 },
    changes: { quantity: null },
  });

  // Invalid quantity text still marks the form dirty so staff can trigger validation on save.
  state.existing[0].quantityInput = '2.5';
  state.existing[1].notes = '';
  assert.equal(hasInventoryChanges(state, baseline), true);
});

test('includes expectedPlantIds only when additions contain a newPlant entry', () => {
  const state = createInventoryState(baseline);
  state.additions.push({ key: '1', plantId: sageId, label: 'Sage', quantityInput: '', notes: '', state: 'current' });
  const existingOnly = diffInventory(state, baseline);
  assert.equal(existingOnly.expectedPlantIds, undefined);

  state.additions.push({ key: '2', newPlant: { plantName: 'Yarrow' }, label: 'Yarrow', quantityInput: '2', notes: 'Edge', state: 'planned' });
  const withNew = diffInventory(state, baseline);
  assert.deepEqual(withNew.expectedPlantIds, [lavenderId, poppyId]);
  assert.deepEqual(withNew.additions[1], {
    newPlant: { plantName: 'Yarrow' },
    quantity: 2,
    notes: 'Edge',
    state: 'planned',
  });
});

test('enforces stage defaults, explicit state on paused/unrecorded stages, and imported long notes', () => {
  assert.equal(canAddPlantsForStage('potential'), false);
  assert.equal(canAddPlantsForStage('archived'), false);
  assert.equal(canAddPlantsForStage('paused'), true);
  assert.equal(defaultAdditionStateForStage('preparing'), 'planned');
  assert.equal(defaultAdditionStateForStage('active'), 'current');
  assert.equal(defaultAdditionStateForStage('paused'), '');
  assert.equal(defaultAdditionStateForStage(null), '');
  assert.equal(requiresExplicitAdditionState('paused'), true);
  assert.equal(requiresExplicitAdditionState(null), true);

  const longNote = 'x'.repeat(MAX_PLANT_NOTES_LENGTH + 50);
  const longBaseline = [{ ...baseline[1], notes: longNote }];
  const state = createInventoryState(longBaseline);
  state.existing[0].quantityInput = '4';
  assert.equal(validateInventory(state, longBaseline, 'active').valid, true);
  assert.deepEqual(diffInventory(state, longBaseline), {
    updates: [{ plantId: poppyId, expectedValues: { quantity: 3 }, changes: { quantity: 4 } }],
  });

  state.additions.push({ key: 'a', plantId: sageId, label: 'Sage', quantityInput: '', notes: '', state: '' });
  const pausedCheck = validateInventory(state, longBaseline, 'paused');
  assert.equal(pausedCheck.valid, false);
  assert.match(pausedCheck.fieldErrors['additions.a.state'], /current or planned/i);

  state.additions[0].state = 'planned';
  assert.equal(validateInventory(state, longBaseline, 'paused').valid, true);

  state.existing[0].quantityInput = String(2147483648);
  assert.equal(validateInventory(state, longBaseline, 'active').valid, false);
});

test('stepper and persistent quantity labels distinguish unknown, zero, and known values', () => {
  assert.equal(stepQuantityInput('', -1), '');
  assert.equal(stepQuantityInput('', 1), '1');
  assert.equal(stepQuantityInput('0', -1), '0');
  assert.equal(stepQuantityInput('0', 1), '1');

  assert.equal(quantityStatusLabel('', null), 'Quantity unknown');
  assert.equal(quantityStatusLabel('', 3), 'Previously 3 → Quantity unknown');
  assert.equal(quantityStatusLabel('0', 0), 'None recorded as remaining');
  assert.equal(quantityStatusLabel('0', null), 'Previously unknown → 0 (none remaining)');
  assert.equal(quantityStatusLabel('4', null), 'Previously unknown → 4');
});
