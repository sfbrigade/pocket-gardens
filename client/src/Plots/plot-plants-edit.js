import { cleanPlantValue, plantDisplayTitle } from '../plants.js';
import { maxPlantQuantity } from './plot-form.js';

export const MAX_PLANT_NOTES_LENGTH = 2000;
export const PLANT_STATE_OPTIONS = [
  { value: 'current', label: 'Current' },
  { value: 'planned', label: 'Planned' },
];

export const plotPlantsDraftKey = (accountId, plotId) => `pocket-gardens:plot-plants-edit:v1:${accountId}:${plotId}`;

export function canAddPlantsForStage (stage) {
  return stage !== 'potential' && stage !== 'archived';
}

export function requiresExplicitAdditionState (stage) {
  return stage === 'paused' || stage == null;
}

export function defaultAdditionStateForStage (stage) {
  if (stage === 'preparing') return 'planned';
  if (stage === 'active') return 'current';
  return '';
}

function quantityToInput (quantity) {
  return quantity == null ? '' : String(quantity);
}

export function parseQuantityInput (input) {
  if (input === '' || input == null) return { valid: true, value: null };
  const text = String(input).trim();
  if (!text) return { valid: true, value: null };
  if (!/^\d+$/.test(text)) return { valid: false, value: null };
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number < 0 || number > maxPlantQuantity) {
    return { valid: false, value: null };
  }
  return { valid: true, value: number };
}

export function stepQuantityInput (input, delta) {
  const parsed = parseQuantityInput(input);
  if (!parsed.valid) return input;
  if (parsed.value == null) return delta > 0 ? '1' : '';
  const next = Math.min(maxPlantQuantity, Math.max(0, parsed.value + delta));
  return String(next);
}

export function createInventoryState (plants = []) {
  const current = plants.filter(plant => plant.state === 'current');
  const planned = plants.filter(plant => plant.state === 'planned');
  return {
    existing: [...current, ...planned].map(plant => ({
      plantId: plant.plantId,
      label: plantDisplayTitle(plant, 'Plant name not recorded'),
      latinName: plant.latinName ?? null,
      quantityInput: quantityToInput(plant.quantity),
      notes: plant.notes ?? '',
      state: plant.state,
    })),
    additions: [],
  };
}

function existingRowDelta (row, baseline) {
  const changes = {};
  const expectedValues = {};

  const parsedQty = parseQuantityInput(row.quantityInput);
  if (parsedQty.valid && parsedQty.value !== (baseline.quantity ?? null)) {
    changes.quantity = parsedQty.value;
    expectedValues.quantity = baseline.quantity ?? null;
  }

  const notes = cleanPlantValue(row.notes);
  if (notes !== cleanPlantValue(baseline.notes)) {
    changes.notes = notes;
    expectedValues.notes = baseline.notes;
  }
  if (row.state !== baseline.state) {
    changes.state = row.state;
    expectedValues.state = baseline.state;
  }

  return Object.keys(changes).length ? { plantId: row.plantId, expectedValues, changes } : null;
}

export function diffInventory (state, baselinePlants, stage) {
  const baselineById = new Map(baselinePlants.map(plant => [plant.plantId, plant]));
  const updates = [];
  for (const row of state.existing) {
    const baseline = baselineById.get(row.plantId);
    if (!baseline) continue;
    const delta = existingRowDelta(row, baseline);
    if (delta) updates.push(delta);
  }

  const additions = state.additions.map(entry => {
    const parsedQty = parseQuantityInput(entry.quantityInput);
    const notes = cleanPlantValue(entry.notes);
    return {
      ...(entry.plantId ? { plantId: entry.plantId } : { newPlant: entry.newPlant }),
      quantity: parsedQty.valid ? parsedQty.value : null,
      ...(notes ? { notes } : {}),
      ...(entry.state ? { state: entry.state } : {}),
    };
  });

  const hasNewPlant = additions.some(entry => Boolean(entry.newPlant));
  const payload = {
    ...(updates.length ? { updates } : {}),
    ...(additions.length ? { additions, expectedStage: stage } : {}),
    ...(hasNewPlant ? { expectedPlantIds: baselinePlants.map(plant => plant.plantId) } : {}),
  };

  return {
    payload,
    updates,
    additions,
    hasNewPlant,
    hasChanges: updates.length > 0 || additions.length > 0,
  };
}

export function validateInventory (state, baselinePlants = [], stage) {
  const baselineById = new Map(baselinePlants.map(plant => [plant.plantId, plant]));
  const fieldErrors = {};
  let formError = '';

  const quantityMessage = `Enter a whole number between 0 and ${maxPlantQuantity.toLocaleString('en-US')}, or leave blank if unknown.`;
  const notesLengthMessage = `Enter at most ${MAX_PLANT_NOTES_LENGTH.toLocaleString('en-US')} characters.`;

  if (state.additions.length && !canAddPlantsForStage(stage)) {
    formError = 'Move this garden to Preparing before adding plants.';
  }
  for (const row of [...state.existing, ...state.additions]) {
    const key = row.key ? `additions.${row.key}` : `existing.${row.plantId}`;
    if (!parseQuantityInput(row.quantityInput).valid) fieldErrors[`${key}.quantity`] = quantityMessage;
    const original = row.key ? null : baselineById.get(row.plantId)?.notes;
    const notes = cleanPlantValue(row.notes);
    if (notes !== cleanPlantValue(original)) {
      if (notes?.includes('\0')) fieldErrors[`${key}.notes`] = 'Remove the invalid character.';
      else if (notes?.length > MAX_PLANT_NOTES_LENGTH) fieldErrors[`${key}.notes`] = notesLengthMessage;
    }
    if (row.key && !row.state) {
      fieldErrors[`${key}.state`] = 'Choose whether this plant is current or planned.';
    }
    if (row.reviewCreation) formError = 'Review new library entries before saving.';
  }

  return { valid: !formError && !Object.keys(fieldErrors).length, fieldErrors, formError };
}

const draftFields = ['quantityInput', 'notes', 'state'];

function sameInput (field, a, b) {
  if (field === 'notes') return cleanPlantValue(a) === cleanPlantValue(b);
  if (field !== 'quantityInput') return a === b;
  const parsed = parseQuantityInput(a);
  return parsed.valid && quantityToInput(parsed.value) === b;
}

export function serializeInventoryDraft (state, baselinePlants, priorDraftBaselines = {}, stage) {
  const baselineById = new Map(baselinePlants.map(plant => [plant.plantId, plant]));
  const edits = {};
  for (const row of state.existing) {
    const plant = baselineById.get(row.plantId);
    const saved = { quantityInput: quantityToInput(plant.quantity), notes: plant.notes ?? '', state: plant.state };
    const changes = {};
    const baseline = {};
    const prior = priorDraftBaselines[row.plantId] ?? {};
    for (const field of draftFields) {
      if (sameInput(field, row[field], saved[field])) continue;
      changes[field] = row[field];
      baseline[field] = Object.hasOwn(prior, field) ? prior[field] : saved[field];
    }
    if (Object.keys(changes).length) edits[row.plantId] = { changes, baseline };
  }
  if (!Object.keys(edits).length && !state.additions.length) return null;
  return {
    edits,
    additions: state.additions,
    stage,
    ...(state.additions.some(row => row.newPlant) && { expectedPlantIds: [...baselineById.keys()] }),
  };
}

export function reconcileInventoryDraft (baselinePlants, stored, stage) {
  const state = createInventoryState(baselinePlants);
  const draftBaselines = {};
  const conflicts = [];
  const byId = new Map(state.existing.map(row => [row.plantId, row]));
  const edits = new Map(Object.entries(stored?.edits ?? {}));
  const expected = stored?.expectedPlantIds;
  const membershipChanged = !Array.isArray(expected) || expected.length !== byId.size || expected.some(id => !byId.has(id));

  for (const entry of Array.isArray(stored?.additions) ? stored.additions : []) {
    if (!entry?.key || typeof entry.label !== 'string' || typeof entry.notes !== 'string' || typeof entry.quantityInput !== 'string') continue;
    if (byId.has(entry.plantId)) {
      // A second staff member may have added the same species with different values.
      edits.set(entry.plantId, { changes: entry, baseline: {} });
      continue;
    }
    if (!entry.plantId && !entry.newPlant?.plantName) continue;
    const addition = { ...entry };
    if (stored.stage !== stage) addition.state = defaultAdditionStateForStage(stage);
    // Inline creations have no server ID until the response arrives. Names alone cannot identify a lost save.
    if (entry.newPlant && membershipChanged) addition.reviewCreation = true;
    state.additions.push(addition);
  }

  for (const row of state.existing) {
    const edit = edits.get(row.plantId);
    if (!edit?.changes) continue;
    const original = {};
    for (const field of draftFields) {
      const value = edit.changes[field];
      if (typeof value !== 'string' || sameInput(field, value, row[field])) continue;
      if (field === 'state' && !PLANT_STATE_OPTIONS.some(option => option.value === value)) continue;
      const saved = row[field];
      original[field] = edit.baseline?.[field] ?? null;
      if (original[field] === null || !sameInput(field, original[field], saved)) {
        conflicts.push({
          plantId: row.plantId,
          label: row.label,
          field: field === 'quantityInput' ? 'quantity' : field,
          savedValue: saved || (field === 'notes' ? '(blank)' : 'Quantity unknown'),
        });
      }
      row[field] = value;
    }
    draftBaselines[row.plantId] = original;
  }
  return { state, draftBaselines, conflicts };
}

export function quantityStatusLabel (quantityInput, baselineQuantity, isAddition = false) {
  const parsed = parseQuantityInput(quantityInput);
  if (!parsed.valid) return 'Enter a whole number or leave blank';

  if (parsed.value == null) {
    if (isAddition || baselineQuantity == null) return 'Quantity unknown';
    return `Previously ${baselineQuantity} → Quantity unknown`;
  }

  if (parsed.value === 0) {
    if (isAddition || baselineQuantity === 0) return 'None recorded as remaining';
    if (baselineQuantity == null) return 'Previously unknown → 0 (none remaining)';
    return `Previously ${baselineQuantity} → 0 (none remaining)`;
  }

  if (isAddition) return `${parsed.value} to record`;
  if (baselineQuantity === parsed.value) return `${parsed.value} recorded`;
  if (baselineQuantity == null) return `Previously unknown → ${parsed.value}`;
  return `Previously ${baselineQuantity} → ${parsed.value}`;
}

export function inventorySaveError (error) {
  if (!error) return '';
  if (error.code === 'ARCHIVED') return error.message || 'Archived gardens are read-only and cannot be edited.';
  return {
    401: 'Sign in again to continue editing.',
    403: 'Only staff can edit a garden’s plant inventory.',
    404: 'This garden is no longer available.',
    409: 'The plant inventory changed while you were editing.',
    422: error.issues?.[0]?.message || error.message || 'Check the plant inventory changes and try again.',
  }[error.status] || 'Unable to save plant inventory. Try again.';
}
