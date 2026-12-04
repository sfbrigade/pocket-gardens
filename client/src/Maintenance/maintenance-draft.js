const draftPrefix = (account, plotId) => `pocket-gardens:maintenance:v2:${account}:${plotId}:`;
export const draftKey = (account, plotId, recordId = 'new') => draftPrefix(account, plotId) + recordId;

export function maintenanceDraftPlotIds (plot, routeId) {
  const uuid = plot.id.startsWith('pg_') ? plot.id.slice(3) : plot.id;
  return [...new Set([plot.id, routeId, plot.legacyGardenId, uuid].filter(Boolean))];
}

export function readMaintenanceDraft (key) {
  if (!key) return null;
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key));
    return value?.submissionId ? value : null;
  } catch { return null; }
}

export function loadMaintenanceDraft (storageKey, previousKeys) {
  const current = readMaintenanceDraft(storageKey);
  for (const key of previousKeys) {
    const draft = readMaintenanceDraft(key);
    if (draft) return { draft: current ?? draft, previousKey: key };
  }
  return { draft: current, previousKey: null };
}

export function clearMaintenanceDraft (key, submissionId) {
  if (!key) return;
  try {
    if (readMaintenanceDraft(key)?.submissionId === submissionId) window.sessionStorage.removeItem(key);
  } catch {}
}

export function readMaintenanceEditDrafts (account, plotIds) {
  try {
    const keys = Object.keys(window.sessionStorage);
    const drafts = new Map();
    for (const plotId of plotIds) {
      const prefix = draftPrefix(account, plotId);
      const newDraftKey = draftKey(account, plotId);
      for (const key of keys.filter((key) => key.startsWith(prefix) && key !== newDraftKey)) {
        const recordId = key.slice(prefix.length);
        const draft = readMaintenanceDraft(key);
        if (draft && !drafts.has(recordId)) drafts.set(recordId, { recordId, date: draft.date });
      }
    }
    return [...drafts.values()];
  } catch { return []; }
}

export function newMaintenanceDraft (date) {
  return { submissionId: crypto.randomUUID(), date, activity: [], observations: [], notes: '', photos: [], plants: [], attempt: null };
}

export function selectObservations (previous, next) {
  const quiet = 'Nothing stood out';
  if (next.includes(quiet) && !previous.includes(quiet)) return [quiet];
  return next.filter((observation) => observation !== quiet);
}

export function maintenancePayload (draft, plotId) {
  return { submissionId: draft.submissionId, plotId, ...editableMaintenanceFields(draft) };
}

function editableMaintenanceFields (draft) {
  return {
    date: draft.date,
    activity: draft.activity,
    observations: draft.observations,
    notes: draft.notes.trim(),
    photos: draft.photos.map(({ id, upload }) => id ? { id } : { upload }),
    plants: draft.plants.map(({ id, plantId, newPlant, quantity }) => {
      if (id) return { id, quantity: quantity === '' ? null : quantity ?? null };
      return { ...(plantId ? { plantId } : { newPlant }), ...(quantity == null || quantity === '' ? {} : { quantity }) };
    }),
  };
}

export function draftFromRecord (record) {
  const draft = { ...newMaintenanceDraft(''), date: record.date || '', notes: record.notes || '', activity: record.activity, observations: record.observations, plants: record.plants, photos: record.photos, version: record.version };
  return { ...draft, baseline: editableMaintenanceFields(draft) };
}

function maintenanceChanges (draft) {
  return Object.entries(editableMaintenanceFields(draft)).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(draft.baseline[key]));
}

export function hasMaintenanceChanges (draft) {
  return Boolean(draft.attempt || draft.uploadsPending) || maintenanceChanges(draft).length > 0;
}

export function editMaintenancePayload (draft) {
  const changes = Object.fromEntries(maintenanceChanges(draft));
  if (changes.plants) {
    const baseline = new Map(draft.baseline.plants.map(({ id, quantity }) => [id, quantity]));
    changes.plants = changes.plants.map((plant) => (
      plant.id && plant.quantity === baseline.get(plant.id) ? { id: plant.id } : plant
    ));
  }
  return { version: draft.version, mutationId: crypto.randomUUID(), ...changes };
}

export function maintenanceError (error) {
  return error.response?.data?.errors?.map(({ message }) => message).join('. ') || error.response?.data?.message || 'Unable to save. Your draft is kept here; try again.';
}
