import { z } from 'zod';

import { assertPlantsExist, createPlant, distinctPlantEntries, plantEntrySchema } from '#models/plant.js';

const PlotPlantInputSchema = plantEntrySchema({
  quantity: z.number().int().nonnegative().max(2147483647).optional(),
  notes: z.string().trim().optional(),
});

export const PlotPlantsInputSchema = distinctPlantEntries(PlotPlantInputSchema, 'This plant is already in the plot');

export const PlotPlantSchema = z.strictObject({
  plantId: z.string().uuid(),
  plantName: z.string().nullable(),
  commonName: z.string().nullable(),
  latinName: z.string().nullable(),
  quantity: z.number().int().nullable(),
  notes: z.string().nullable(),
  state: z.enum(['planned', 'current']),
});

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
