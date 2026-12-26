import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canAddPlantsForStage,
  createInventoryState,
  defaultAdditionStateForStage,
  diffInventory,
  MAX_PLANT_NOTES_LENGTH,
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

  state.existing[0].quantityInput = '5';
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

test('serializes delta-only drafts, drops already-committed changes, and flags baseline conflicts', () => {
  const state = createInventoryState(baseline);
  state.existing[0].quantityInput = '6';
  state.existing[1].notes = 'Water weekly';
  state.additions.push({ key: 'add-1', plantId: sageId, label: 'Sage', quantityInput: '2', notes: '', state: 'current' });

  const serialized = serializeInventoryDraft(state, baseline);
  assert.deepEqual(Object.keys(serialized.edits).sort(), [poppyId, lavenderId].sort());
  assert.equal(serialized.edits[poppyId].changes.quantityInput, '6');
  assert.equal(serialized.edits[poppyId].baseline.quantityInput, '3');

  const latestServer = [
    { ...baseline[0], notes: 'Water weekly' },
    { ...baseline[1], quantity: 9 },
    { plantId: sageId, plantName: 'Sage', latinName: null, quantity: 2, notes: null, state: 'current' },
  ];
  const reconciled = reconcileInventoryDraft(latestServer, serialized);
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

test('reloading a lost inline save requires review even after reopening the draft', () => {
  const state = createInventoryState([]);
  state.additions.push({ key: 'new', newPlant: { plantName: 'Sage' }, label: 'Sage', quantityInput: '2', notes: '', state: 'current' });
  const draft = serializeInventoryDraft(state, [], {}, 'active');
  const saved = [{ plantId: sageId, plantName: 'Sage', quantity: 2, notes: null, state: 'current' }];
  const restored = reconcileInventoryDraft(saved, draft, 'active');
  assert.match(validateInventory(restored.state, saved, 'active').formError, /Review/);
  const reopened = reconcileInventoryDraft(saved, serializeInventoryDraft(restored.state, saved, {}, 'active'), 'active');
  assert.equal(validateInventory(reopened.state, saved, 'active').valid, false);
  reopened.state.additions = [];
  assert.deepEqual(diffInventory(reopened.state, saved, 'active'), {});
});

test('concurrent additions retain differing staff input and a newly paused garden requires a choice', () => {
  const state = createInventoryState([]);
  state.additions.push({ key: 'add', plantId: sageId, label: 'Sage', quantityInput: '7', notes: 'Sunny', state: 'current' });
  const draft = serializeInventoryDraft(state, [], {}, 'active');
  const paused = reconcileInventoryDraft([], draft, 'paused');
  assert.equal(paused.state.additions[0].state, '');
  assert.equal(validateInventory(paused.state, [], 'paused').valid, false);

  const saved = [{ plantId: sageId, plantName: 'Sage', quantity: 1, notes: null, state: 'planned' }];
  const restored = reconcileInventoryDraft(saved, draft, 'active');
  assert.deepEqual(restored.conflicts, [
    { plantId: sageId, label: 'Sage', field: 'quantity', savedValue: '1' },
    { plantId: sageId, label: 'Sage', field: 'notes', savedValue: '(blank)' },
    { plantId: sageId, label: 'Sage', field: 'state', savedValue: 'Planned' },
  ]);
  assert.deepEqual(diffInventory(restored.state, saved, 'active'), {
    updates: [{ plantId: sageId, expectedValues: { quantity: 1, notes: null, state: 'planned' }, changes: { quantity: 7, notes: 'Sunny', state: 'current' } }],
  });
});
