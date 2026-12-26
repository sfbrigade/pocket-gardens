import { z } from 'zod';

import { PLOT_STAGES } from '#lib/plot-lifecycle.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { ValidationError } from '#lib/validation-error.js';
import { assertPlantsExist, createPlant, distinctPlantEntries, plantEntrySchema, PlantPhotoSchema } from '#models/plant.js';

export const PLOT_PLANT_STATES = ['planned', 'current'];
export const MAX_PLANT_QUANTITY = 2147483647;
export const MAX_PLANT_NOTES_LENGTH = 2000;

const PlantStateSchema = z.enum(PLOT_PLANT_STATES);
const PlantQuantitySchema = z.number().int().nonnegative().max(MAX_PLANT_QUANTITY);
const PlantNotesChangeSchema = z.string()
  .trim()
  .max(MAX_PLANT_NOTES_LENGTH, `Enter at most ${MAX_PLANT_NOTES_LENGTH} characters.`)
  .refine(value => !value.includes('\0'), 'Remove the invalid character.');

const PlotPlantInputSchema = plantEntrySchema({
  quantity: PlantQuantitySchema.optional(),
  notes: z.string().trim().optional(),
});

export const PlotPlantsInputSchema = distinctPlantEntries(PlotPlantInputSchema, 'This plant is already in the plot');

const ExpectedPlantValuesSchema = z.strictObject({
  quantity: PlantQuantitySchema.nullable().optional(),
  notes: z.string().nullable().optional(),
  state: PlantStateSchema.optional(),
});

const PlotPlantChangesSchema = z.strictObject({
  quantity: PlantQuantitySchema.nullable().optional(),
  notes: PlantNotesChangeSchema.nullable().optional(),
  state: PlantStateSchema.optional(),
});

const PlotPlantUpdateSchema = z.strictObject({
  plantId: z.uuid(),
  expectedValues: ExpectedPlantValuesSchema,
  changes: PlotPlantChangesSchema,
}).superRefine(({ expectedValues, changes }, ctx) => {
  const changeKeys = Object.keys(changes);
  if (!changeKeys.length) {
    ctx.addIssue({ code: 'custom', path: ['changes'], message: 'At least one field is required to update a plant entry' });
    return;
  }
  const expectedKeys = Object.keys(expectedValues);
  if (expectedKeys.length !== changeKeys.length || !changeKeys.every(key => Object.hasOwn(expectedValues, key))) {
    ctx.addIssue({ code: 'custom', path: ['expectedValues'], message: 'Expected values must match the fields being updated' });
  }
});

const PlotPlantAdditionSchema = plantEntrySchema({
  quantity: PlantQuantitySchema.nullable().optional(),
  notes: PlantNotesChangeSchema.nullable().optional(),
  state: PlantStateSchema.optional(),
});

export const PlotPlantsPatchSchema = z.strictObject({
  updates: z.array(PlotPlantUpdateSchema).default([]),
  additions: distinctPlantEntries(PlotPlantAdditionSchema, 'This plant is already being added').default([]),
  expectedPlantIds: z.array(z.uuid()).optional(),
}).superRefine(({ updates, additions, expectedPlantIds }, ctx) => {
  if (!updates.length && !additions.length) {
    ctx.addIssue({ code: 'custom', path: ['body'], message: 'At least one plant inventory change is required' });
  }
  const updatedIds = new Set();
  updates.forEach(({ plantId }, index) => {
    if (updatedIds.has(plantId)) {
      ctx.addIssue({ code: 'custom', path: ['updates', index, 'plantId'], message: 'Duplicate plant update' });
    }
    updatedIds.add(plantId);
  });
  additions.forEach((entry, index) => {
    if (entry.plantId && updatedIds.has(entry.plantId)) {
      ctx.addIssue({ code: 'custom', path: ['additions', index, 'plantId'], message: 'Cannot both add and update the same plant' });
    }
  });
  if (expectedPlantIds !== undefined) {
    const seenExpected = new Set();
    expectedPlantIds.forEach((plantId, index) => {
      if (seenExpected.has(plantId)) {
        ctx.addIssue({ code: 'custom', path: ['expectedPlantIds', index], message: 'Duplicate expected plant ID' });
      }
      seenExpected.add(plantId);
    });
  } else if (additions.some(entry => entry.newPlant)) {
    ctx.addIssue({ code: 'custom', path: ['expectedPlantIds'], message: 'Expected plant list is required when adding a new Plant Library entry' });
  }
});

export const PlotPlantSchema = z.strictObject({
  plantId: z.uuid(),
  plantName: z.string().nullable(),
  commonName: z.string().nullable(),
  latinName: z.string().nullable(),
  quantity: z.number().int().nullable(),
  notes: z.string().nullable(),
  state: PlantStateSchema,
});

const GardenSchema = z.strictObject({
  id: z.uuid(),
  displayId: DisplayIdSchema,
  name: z.string().nullable(),
  address: z.string().nullable(),
  stage: z.enum(PLOT_STAGES).nullable(),
});

export const PlotPlantDetailSchema = z.strictObject({
  today: z.iso.date(),
  garden: GardenSchema.extend({ gardenCareNote: z.string().nullable() }),
  planting: PlotPlantSchema.pick({ plantId: true, state: true, quantity: true, notes: true }),
  plant: z.strictObject({
    id: z.uuid(),
    plantName: z.string().nullable(),
    commonName: z.string().nullable(),
    latinName: z.string().nullable(),
    characteristics: z.string().nullable(),
    careInstructions: z.string().nullable(),
    photo: PlantPhotoSchema.nullable(),
  }),
  lastRecordedPlantingDate: z.iso.date().nullable(),
  otherGardens: z.array(GardenSchema),
});

export function formatPlantGarden (plot) {
  return {
    id: plot.id,
    displayId: formatDisplayId(plot.displayNumber),
    name: plot.name,
    address: plot.streetCityAddress?.trim() || plot.streetAddress?.trim() || null,
    stage: plot.stage,
  };
}

export async function createPlotPlants (tx, plot, entries = []) {
  await assertPlantsExist(tx, entries, 'A selected plant no longer exists');
  const plantings = [];
  for (const entry of entries) {
    let plantId = entry.plantId;
    if (entry.newPlant) {
      const plant = await createPlant(tx, entry.newPlant);
      plantId = plant.id;
    }
    plantings.push({
      plotId: plot.id,
      plantId,
      quantity: entry.quantity,
      notes: entry.notes,
      state: plot.stage === 'active' ? 'current' : 'planned',
    });
  }
  if (plantings.length) await tx.plotPlant.createMany({ data: plantings });
}

export async function applyPlotPlantsChanges (tx, plot, { updates = [], additions = [], expectedPlantIds }) {
  if (plot.stage === 'potential' && additions.length) {
    throw new ValidationError('additions', 'Move this garden to Preparing before adding plants.');
  }
  if ((plot.stage === 'paused' || plot.stage == null) && additions.some(entry => entry.state === undefined)) {
    throw new ValidationError('additions', 'Choose whether each added plant is current or planned.');
  }

  const currentRows = await tx.plotPlant.findMany({
    where: { plotId: plot.id },
    select: { plantId: true, quantity: true, notes: true, state: true },
  });
  const byPlantId = new Map(currentRows.map(row => [row.plantId, row]));

  if (expectedPlantIds !== undefined) {
    const matches = expectedPlantIds.length === byPlantId.size && expectedPlantIds.every(id => byPlantId.has(id));
    if (!matches) return { conflict: true };
  }
  for (const entry of additions) {
    if (entry.plantId && byPlantId.has(entry.plantId)) return { conflict: true };
  }
  for (const { plantId, expectedValues } of updates) {
    const row = byPlantId.get(plantId);
    if (!row) return { conflict: true };
    for (const [field, expected] of Object.entries(expectedValues)) {
      if ((row[field] ?? null) !== (expected ?? null)) return { conflict: true };
    }
  }

  await assertPlantsExist(tx, additions, 'A selected plant no longer exists');

  for (const { plantId, changes } of updates) {
    const data = {};
    if (Object.hasOwn(changes, 'quantity')) data.quantity = changes.quantity;
    if (Object.hasOwn(changes, 'notes')) data.notes = changes.notes === '' ? null : changes.notes;
    if (Object.hasOwn(changes, 'state')) data.state = changes.state;
    await tx.plotPlant.update({
      where: { plotId_plantId: { plotId: plot.id, plantId } },
      data,
    });
  }

  const defaultState = plot.stage === 'preparing' ? 'planned' : 'current';
  const newRows = [];
  for (const entry of additions) {
    let plantId = entry.plantId;
    if (entry.newPlant) {
      const plant = await createPlant(tx, entry.newPlant);
      plantId = plant.id;
    }
    newRows.push({
      plotId: plot.id,
      plantId,
      quantity: entry.quantity ?? null,
      notes: entry.notes ? entry.notes : null,
      state: entry.state ?? defaultState,
    });
  }
  if (newRows.length) await tx.plotPlant.createMany({ data: newRows });

  return { conflict: false };
}
