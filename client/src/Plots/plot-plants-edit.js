import { cleanPlantValue, plantDisplayTitle } from '../plants.js';
import { maxPlantQuantity } from './plot-form.js';

export const MAX_PLANT_NOTES_LENGTH = 2000;
export const PLANT_STATE_OPTIONS = [
  { value: 'current', label: 'Current' },
  { value: 'planned', label: 'Planned' },
];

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
  const text = String(input ?? '').trim();
  if (!text) return { valid: true, value: null };
  if (!/^\d+$/.test(text)) return { valid: false, value: null };
  const number = Number(text);
  if (number > maxPlantQuantity) {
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

export function hasInventoryChanges (state, baselinePlants = []) {
  if (state.additions.length > 0) return true;
  const baselineById = new Map(baselinePlants.map(plant => [plant.plantId, plant]));
  return state.existing.some(row => {
    const baseline = baselineById.get(row.plantId);
    if (!baseline) return false;
    const parsedQty = parseQuantityInput(row.quantityInput);
    const quantityChanged = !parsedQty.valid || parsedQty.value !== (baseline.quantity ?? null);
    return quantityChanged ||
      cleanPlantValue(row.notes) !== cleanPlantValue(baseline.notes) ||
      row.state !== baseline.state;
  });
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
  return {
    ...(updates.length ? { updates } : {}),
    ...(additions.length ? { additions, expectedStage: stage } : {}),
    ...(hasNewPlant ? { expectedPlantIds: baselinePlants.map(plant => plant.plantId) } : {}),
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
  }

  return { valid: !formError && !Object.keys(fieldErrors).length, fieldErrors, formError };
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
