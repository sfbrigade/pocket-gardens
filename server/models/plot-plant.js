import { z } from 'zod';

import { PLOT_STAGES } from '#lib/plot-lifecycle.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { assertPlantsExist, createPlant, distinctPlantEntries, plantEntrySchema, PlantPhotoSchema } from '#models/plant.js';

const PlotPlantInputSchema = plantEntrySchema({
  quantity: z.number().int().nonnegative().max(2147483647).optional(),
  notes: z.string().trim().optional(),
});

export const PlotPlantsInputSchema = distinctPlantEntries(PlotPlantInputSchema, 'This plant is already in the plot');

export const PlotPlantSchema = z.strictObject({
  plantId: z.uuid(),
  plantName: z.string().nullable(),
  commonName: z.string().nullable(),
  latinName: z.string().nullable(),
  quantity: z.number().int().nullable(),
  notes: z.string().nullable(),
  state: z.enum(['planned', 'current']),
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
