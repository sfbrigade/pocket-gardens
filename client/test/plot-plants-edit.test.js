import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canAddPlantsForStage,
  createInventoryState,
  defaultAdditionStateForStage,
  diffInventory,
  MAX_PLANT_NOTES_LENGTH,
  MAX_PLANT_QUANTITY,
  quantityStatusLabel,
  reconcileInventoryDraft,
  requiresExplicitAdditionState,
  serializeInventoryDraft,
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

  // Editing only poppy quantity leaves lavender untouched (not in updates).
  state.existing[0].quantityInput = '5';
  const diff = diffInventory(state, baseline);
  assert.equal(diff.hasChanges, true);
  assert.deepEqual(diff.payload, {
    updates: [{ plantId: poppyId, expectedValues: { quantity: 3 }, changes: { quantity: 5 } }],
  });

  // Editing notes on lavender does not alter its unknown quantity.
  state.existing[1].notes = 'Needs full sun';
  const notesDiff = diffInventory(state, baseline);
  assert.deepEqual(notesDiff.updates[1], {
    plantId: lavenderId,
    expectedValues: { notes: null },
    changes: { notes: 'Needs full sun' },
  });

  // Clearing poppy quantity explicitly sends quantity: null.
  state.existing[0].quantityInput = '';
  const clearDiff = diffInventory(state, baseline);
  assert.deepEqual(clearDiff.updates[0], {
    plantId: poppyId,
    expectedValues: { quantity: 3 },
    changes: { quantity: null },
  });
});

test('includes expectedPlantIds only when additions contain a newPlant entry', () => {
  const state = createInventoryState(baseline);
  state.additions.push({ key: '1', plantId: sageId, label: 'Sage', quantityInput: '', notes: '', state: 'current' });
  const existingOnly = diffInventory(state, baseline);
  assert.equal(existingOnly.hasNewPlant, false);
  assert.equal(existingOnly.payload.expectedPlantIds, undefined);

  state.additions.push({ key: '2', newPlant: { plantName: 'Yarrow' }, label: 'Yarrow', quantityInput: '2', notes: 'Edge', state: 'planned' });
  const withNew = diffInventory(state, baseline);
  assert.equal(withNew.hasNewPlant, true);
  assert.deepEqual(withNew.payload.expectedPlantIds, [lavenderId, poppyId]);
  assert.deepEqual(withNew.payload.additions[1], {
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
  // Unchanged imported long note does not block quantity validation or diffing.
  assert.equal(validateInventory(state, longBaseline, 'active').valid, true);
  assert.deepEqual(diffInventory(state, longBaseline).payload, {
    updates: [{ plantId: poppyId, expectedValues: { quantity: 3 }, changes: { quantity: 4 } }],
  });

  // Adding to a paused garden without selecting Current/Planned fails validation.
  state.additions.push({ key: 'a', plantId: sageId, label: 'Sage', quantityInput: '', notes: '', state: '' });
  const pausedCheck = validateInventory(state, longBaseline, 'paused');
  assert.equal(pausedCheck.valid, false);
  assert.match(pausedCheck.fieldErrors['additions.a.state'], /current or planned/i);

  state.additions[0].state = 'planned';
  assert.equal(validateInventory(state, longBaseline, 'paused').valid, true);

  // Quantity overflow fails validation.
  state.existing[0].quantityInput = String(MAX_PLANT_QUANTITY + 1);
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

test('serializes delta-only drafts, drops already-committed changes, and flags baseline conflicts', () => {
  const state = createInventoryState(baseline);
  state.existing[0].quantityInput = '6';
  state.existing[1].notes = 'Water weekly';
  state.additions.push({ key: 'add-1', plantId: sageId, label: 'Sage', quantityInput: '2', notes: '', state: 'current' });

  const serialized = serializeInventoryDraft(state, baseline);
  assert.deepEqual(Object.keys(serialized.edits).sort(), [poppyId, lavenderId].sort());
  assert.equal(serialized.edits[poppyId].changes.quantityInput, '6');
  assert.equal(serialized.edits[poppyId].baseline.quantityInput, '3');

  // Reopening after lavender note & sage addition already committed, while poppy changed concurrently from 3 to 9.
  const latestServer = [
    { ...baseline[0], notes: 'Water weekly' },
    { ...baseline[1], quantity: 9 },
    { plantId: sageId, plantName: 'Sage', latinName: null, quantity: 2, notes: null, state: 'current' },
  ];
  const reconciled = reconcileInventoryDraft(latestServer, serialized);
  assert.equal(reconciled.restored, true);
  assert.equal(reconciled.state.additions.length, 0);
  assert.equal(reconciled.state.existing.find(r => r.plantId === poppyId).quantityInput, '6');
  assert.equal(reconciled.conflicts.length, 1);
  assert.deepEqual(reconciled.conflicts[0], {
    plantId: poppyId,
    label: 'California Poppy',
    field: 'quantity',
    savedValue: '9',
  });
});
