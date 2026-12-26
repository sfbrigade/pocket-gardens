import { plantDisplayTitle } from '../plants.js';

export const MAX_PLANT_QUANTITY = 2147483647;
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

export function canAddMaintenanceUpdateForStage (stage) {
  return ['potential', 'preparing', 'active', 'paused'].includes(stage);
}

export function sortInventoryPlants (plants = []) {
  const current = plants.filter(plant => plant.state !== 'planned');
  const planned = plants.filter(plant => plant.state === 'planned');
  return [...current, ...planned];
}

export function quantityToInput (quantity) {
  return quantity == null ? '' : String(quantity);
}

export function parseQuantityInput (input) {
  if (input === '' || input == null) return { valid: true, value: null };
  if (typeof input === 'number') {
    if (Number.isSafeInteger(input) && input >= 0 && input <= MAX_PLANT_QUANTITY) {
      return { valid: true, value: input };
    }
    return { valid: false, value: null };
  }
  const text = String(input).trim();
  if (!text) return { valid: true, value: null };
  if (!/^\d+$/.test(text)) return { valid: false, value: null };
  const number = Number(text);
  if (!Number.isSafeInteger(number) || number < 0 || number > MAX_PLANT_QUANTITY) {
    return { valid: false, value: null };
  }
  return { valid: true, value: number };
}

export function stepQuantityInput (input, delta) {
  const parsed = parseQuantityInput(input);
  if (!parsed.valid) return input;
  if (parsed.value == null) return delta > 0 ? '1' : '';
  const next = Math.min(MAX_PLANT_QUANTITY, Math.max(0, parsed.value + delta));
  return String(next);
}

export function normalizeNotesInput (notes) {
  if (typeof notes !== 'string') return null;
  const trimmed = notes.trim();
  return trimmed || null;
}

export function createInventoryState (plants = []) {
  return {
    existing: sortInventoryPlants(plants).map(plant => ({
      plantId: plant.plantId,
      label: plantDisplayTitle(plant, 'Plant name not recorded'),
      latinName: plant.latinName ?? null,
      quantityInput: quantityToInput(plant.quantity),
      notes: plant.notes ?? '',
      state: plant.state === 'planned' ? 'planned' : 'current',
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

  // Only inspect/send notes when the user changed the raw input string,
  // so legacy imported notes over the max length never block quantity edits.
  if (row.notes !== (baseline.notes ?? '')) {
    const nextNotes = normalizeNotesInput(row.notes);
    const baseNotes = normalizeNotesInput(baseline.notes);
    if (nextNotes !== baseNotes) {
      changes.notes = nextNotes;
      expectedValues.notes = baseline.notes ?? null;
    }
  }

  const baseState = baseline.state === 'planned' ? 'planned' : 'current';
  if (row.state !== baseState) {
    changes.state = row.state;
    expectedValues.state = baseState;
  }

  return Object.keys(changes).length ? { plantId: row.plantId, expectedValues, changes } : null;
}

export function diffInventory (state, baselinePlants = []) {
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
    const notes = normalizeNotesInput(entry.notes);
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
    ...(additions.length ? { additions } : {}),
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

  const quantityMessage = `Enter a whole number between 0 and ${MAX_PLANT_QUANTITY.toLocaleString('en-US')}, or leave blank if unknown.`;
  const notesLengthMessage = `Enter at most ${MAX_PLANT_NOTES_LENGTH.toLocaleString('en-US')} characters.`;

  for (const row of state.existing) {
    const baseline = baselineById.get(row.plantId);
    const parsedQty = parseQuantityInput(row.quantityInput);
    if (!parsedQty.valid) {
      fieldErrors[`existing.${row.plantId}.quantity`] = quantityMessage;
    }
    if (baseline && row.notes !== (baseline.notes ?? '')) {
      const trimmed = row.notes.trim();
      if (trimmed.includes('\0')) {
        fieldErrors[`existing.${row.plantId}.notes`] = 'Remove the invalid character.';
      } else if (trimmed.length > MAX_PLANT_NOTES_LENGTH) {
        fieldErrors[`existing.${row.plantId}.notes`] = notesLengthMessage;
      }
    }
  }

  if (state.additions.length && !canAddPlantsForStage(stage)) {
    formError = 'Move this garden to Preparing before adding plants.';
  }

  for (const entry of state.additions) {
    const parsedQty = parseQuantityInput(entry.quantityInput);
    if (!parsedQty.valid) {
      fieldErrors[`additions.${entry.key}.quantity`] = quantityMessage;
    }
    const trimmed = (entry.notes ?? '').trim();
    if (trimmed.includes('\0')) {
      fieldErrors[`additions.${entry.key}.notes`] = 'Remove the invalid character.';
    } else if (trimmed.length > MAX_PLANT_NOTES_LENGTH) {
      fieldErrors[`additions.${entry.key}.notes`] = notesLengthMessage;
    }
    if (requiresExplicitAdditionState(stage) && entry.state !== 'current' && entry.state !== 'planned') {
      fieldErrors[`additions.${entry.key}.state`] = 'Choose whether this plant is current or planned.';
    }
  }

  return {
    valid: !formError && Object.keys(fieldErrors).length === 0,
    fieldErrors,
    formError,
  };
}

export function serializeInventoryDraft (state, baselinePlants = [], priorDraftBaselines = {}) {
  const baselineById = new Map(baselinePlants.map(plant => [plant.plantId, plant]));
  const edits = {};

  for (const row of state.existing) {
    const baseline = baselineById.get(row.plantId);
    if (!baseline) continue;
    const changes = {};
    const original = {};
    const prior = priorDraftBaselines[row.plantId] ?? {};

    const baseQty = quantityToInput(baseline.quantity);
    if (row.quantityInput !== baseQty) {
      changes.quantityInput = row.quantityInput;
      original.quantityInput = Object.hasOwn(prior, 'quantityInput') ? prior.quantityInput : baseQty;
    }

    const baseNotes = baseline.notes ?? '';
    if (row.notes !== baseNotes && normalizeNotesInput(row.notes) !== normalizeNotesInput(baseNotes)) {
      changes.notes = row.notes;
      original.notes = Object.hasOwn(prior, 'notes') ? prior.notes : baseNotes;
    }

    const baseState = baseline.state === 'planned' ? 'planned' : 'current';
    if (row.state !== baseState) {
      changes.state = row.state;
      original.state = Object.hasOwn(prior, 'state') ? prior.state : baseState;
    }

    if (Object.keys(changes).length) {
      edits[row.plantId] = { changes, baseline: original };
    }
  }

  const additions = state.additions.map(entry => ({
    key: entry.key,
    ...(entry.plantId ? { plantId: entry.plantId } : { newPlant: entry.newPlant }),
    label: entry.label,
    quantityInput: entry.quantityInput,
    notes: entry.notes,
    state: entry.state,
  }));

  if (!Object.keys(edits).length && !additions.length) return null;
  return { edits, additions };
}

export function reconcileInventoryDraft (baselinePlants = [], stored) {
  const state = createInventoryState(baselinePlants);
  if (!stored || typeof stored !== 'object') {
    return { state, draftBaselines: {}, conflicts: [], restored: false };
  }

  const baselineById = new Map(baselinePlants.map(plant => [plant.plantId, plant]));
  const draftBaselines = {};
  const conflicts = [];
  let restored = false;

  const storedEdits = stored.edits && typeof stored.edits === 'object' ? stored.edits : {};
  state.existing = state.existing.map(row => {
    const entry = storedEdits[row.plantId];
    const baseline = baselineById.get(row.plantId);
    if (!entry?.changes || !baseline) return row;

    const next = { ...row };
    const recordedBaseline = entry.baseline ?? {};
    const keptBaselines = {};

    if (typeof entry.changes.quantityInput === 'string') {
      const currentInput = quantityToInput(baseline.quantity);
      const parsedDraft = parseQuantityInput(entry.changes.quantityInput);
      const alreadyCommitted = parsedDraft.valid && parsedDraft.value === (baseline.quantity ?? null);
      if (!alreadyCommitted) {
        next.quantityInput = entry.changes.quantityInput;
        restored = true;
        if (typeof recordedBaseline.quantityInput === 'string') {
          keptBaselines.quantityInput = recordedBaseline.quantityInput;
          if (recordedBaseline.quantityInput !== currentInput) {
            conflicts.push({
              plantId: row.plantId,
              label: row.label,
              field: 'quantity',
              savedValue: baseline.quantity == null ? 'Quantity unknown' : String(baseline.quantity),
            });
          }
        }
      }
    }

    if (typeof entry.changes.notes === 'string') {
      const currentNotes = baseline.notes ?? '';
      const alreadyCommitted = normalizeNotesInput(entry.changes.notes) === normalizeNotesInput(currentNotes);
      if (!alreadyCommitted) {
        next.notes = entry.changes.notes;
        restored = true;
        if (typeof recordedBaseline.notes === 'string') {
          keptBaselines.notes = recordedBaseline.notes;
          if (normalizeNotesInput(recordedBaseline.notes) !== normalizeNotesInput(currentNotes)) {
            conflicts.push({
              plantId: row.plantId,
              label: row.label,
              field: 'notes',
              savedValue: normalizeNotesInput(currentNotes) ?? '(blank)',
            });
          }
        }
      }
    }

    if (entry.changes.state === 'current' || entry.changes.state === 'planned') {
      const currentState = baseline.state === 'planned' ? 'planned' : 'current';
      if (entry.changes.state !== currentState) {
        next.state = entry.changes.state;
        restored = true;
        if (recordedBaseline.state === 'current' || recordedBaseline.state === 'planned') {
          keptBaselines.state = recordedBaseline.state;
          if (recordedBaseline.state !== currentState) {
            conflicts.push({
              plantId: row.plantId,
              label: row.label,
              field: 'state',
              savedValue: currentState === 'planned' ? 'Planned' : 'Current',
            });
          }
        }
      }
    }

    if (Object.keys(keptBaselines).length) {
      draftBaselines[row.plantId] = keptBaselines;
    }
    return next;
  });

  const storedAdditions = Array.isArray(stored.additions) ? stored.additions : [];
  const seenKeys = new Set();
  for (const entry of storedAdditions) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.plantId && baselineById.has(entry.plantId)) continue;
    if (!entry.plantId && !entry.newPlant?.plantName) continue;
    const dedupeKey = entry.plantId ?? JSON.stringify(entry.newPlant);
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    state.additions.push({
      key: typeof entry.key === 'string' && entry.key ? entry.key : `restored-${seenKeys.size}`,
      ...(entry.plantId ? { plantId: entry.plantId } : { newPlant: entry.newPlant }),
      label: typeof entry.label === 'string' && entry.label ? entry.label : (entry.newPlant?.plantName ?? 'Added plant'),
      quantityInput: typeof entry.quantityInput === 'string' ? entry.quantityInput : '',
      notes: typeof entry.notes === 'string' ? entry.notes : '',
      state: entry.state === 'current' || entry.state === 'planned' ? entry.state : '',
    });
    restored = true;
  }

  return { state, draftBaselines, conflicts, restored };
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
