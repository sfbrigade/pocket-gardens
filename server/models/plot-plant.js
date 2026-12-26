import { z } from 'zod';

import { PLOT_STAGES } from '#lib/plot-lifecycle.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { ValidationError } from '#lib/validation-error.js';
import { assertPlantsExist, createPlant, distinctPlantEntries, plantEntrySchema, PlantPhotoSchema } from '#models/plant.js';

export const MAX_PLANT_QUANTITY = 2147483647;
export const MAX_PLANT_NOTES_LENGTH = 2000;

const PlantStateSchema = z.enum(['planned', 'current']);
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

const PlantId = z.uuid().toLowerCase();

const PlotPlantChangesSchema = z.strictObject({
  quantity: PlantQuantitySchema.nullable().optional(),
  notes: PlantNotesChangeSchema.nullable().optional(),
  state: PlantStateSchema.optional(),
});

const PlotPlantUpdateSchema = z.strictObject({
  plantId: PlantId,
  // Imported notes can exceed today's limit. Compare the original text verbatim.
  expectedValues: PlotPlantChangesSchema.extend({ notes: z.string().nullable().optional() }),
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
  plantId: PlantId.optional(),
  ...PlotPlantChangesSchema.shape,
}).refine(({ newPlant }) => !newPlant || Object.values(newPlant).every(name => !name.includes('\0')), 'Remove the invalid character from the plant name.');

export const PlotPlantsPatchSchema = z.strictObject({
  updates: z.array(PlotPlantUpdateSchema).default([]),
  additions: distinctPlantEntries(PlotPlantAdditionSchema, 'This plant is already being added').default([]),
  expectedStage: z.enum(PLOT_STAGES).nullable().optional(),
  expectedPlantIds: z.array(PlantId).optional(),
}).superRefine(({ updates, additions, expectedPlantIds }, ctx) => {
  if (!updates.length && !additions.length) {
    ctx.addIssue({ code: 'custom', path: ['body'], message: 'At least one plant inventory change is required' });
  }
  const updatedIds = new Set(updates.map(entry => entry.plantId));
  if (updatedIds.size !== updates.length) {
    ctx.addIssue({ code: 'custom', path: ['updates'], message: 'Duplicate plant update' });
  }
  additions.forEach((entry, index) => {
    if (entry.plantId && updatedIds.has(entry.plantId)) {
      ctx.addIssue({ code: 'custom', path: ['additions', index, 'plantId'], message: 'Cannot both add and update the same plant' });
    }
  });
  if (expectedPlantIds !== undefined) {
    if (new Set(expectedPlantIds).size !== expectedPlantIds.length) {
      ctx.addIssue({ code: 'custom', path: ['expectedPlantIds'], message: 'Duplicate expected plant ID' });
    }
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
      state: entry.state ?? (plot.stage === 'active' ? 'current' : 'planned'),
    });
  }
  if (plantings.length) await tx.plotPlant.createMany({ data: plantings });
}

export async function applyPlotPlantsChanges (tx, plot, { updates = [], additions = [], expectedPlantIds, expectedStage }) {
  if (additions.length && expectedStage !== undefined && expectedStage !== plot.stage) return { conflict: true };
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
      if (row[field] !== expected) return { conflict: true };
    }
  }

  for (const { plantId, changes } of updates) {
    await tx.plotPlant.update({
      where: { plotId_plantId: { plotId: plot.id, plantId } },
      data: changes.notes === '' ? { ...changes, notes: null } : changes,
    });
  }
  await createPlotPlants(tx, plot, additions.map(entry => ({ ...entry, notes: entry.notes || null })));
  return { conflict: false };
}
