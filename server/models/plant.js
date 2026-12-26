import crypto from 'node:crypto';
import { z } from 'zod';

import { assetUrl } from '#lib/assets.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { offsetPaginationFields } from '#lib/offset-pagination.js';
import { cleanupFailedPhotoCopies, cleanupPhotoObjects, syncPhotos } from '#lib/photos.js';
import { ExistingPhotoSchema, NewPhotoSchema, uniquePhotos } from '#lib/upload-policy.js';
import { ValidationError } from '#lib/validation-error.js';

const referenceFields = {
  characteristics: z.string().nullable(),
  careInstructions: z.string().nullable(),
};

function plantText (limit, message = 'Enter text or clear this field.') {
  return z.string({ error: message }).trim().min(1, message)
    .max(limit, 'Enter at most ' + limit + ' characters.')
    .refine(value => !value.includes('\0'), 'Remove the invalid character.');
}

const plantName = plantText(200, 'Enter a plant name.');
const otherName = plantText(200);
const referenceText = plantText(10000);

export const PlantPhotoSchema = z.strictObject({
  id: z.uuid(),
  url: z.string(),
});

export const PLANT_PAGINATION_LIMITS = { maxOffset: 2147483647 };

export const PlantListQuerySchema = z.strictObject({
  ...offsetPaginationFields(PLANT_PAGINATION_LIMITS),
  search: z.string().trim().min(1).max(200).refine((value) => !value.includes('\0'), 'Invalid search text').optional(),
});

export const PlantSchema = z.object({
  id: z.uuid(),
  airtableId: z.string(),
  createdAt: z.string(),
  plantName: z.string().optional().nullable(),
  latinName: z.string().optional().nullable(),
  commonName: z.string().optional().nullable(),
  locations: z.string().optional().nullable(),
  numberPlanted: z.number().int().optional().nullable(),
  photos: z.array(PlantPhotoSchema),
});

export const PlantDetailSchema = PlantSchema.extend(referenceFields);

export const AdminPlantGardenSchema = z.strictObject({
  plotId: z.uuid(),
  displayId: DisplayIdSchema,
  name: z.string().nullable(),
  streetAddress: z.string().nullable(),
  stage: z.string().nullable(),
  state: z.enum(['planned', 'current']),
});

export const AdminPlantSchema = z.strictObject({
  id: z.uuid(),
  createdAt: z.string(),
  plantName: z.string().nullable(),
  latinName: z.string().nullable(),
  commonName: z.string().nullable(),
  photos: z.array(PlantPhotoSchema),
  gardenCount: z.number().int().nonnegative(),
});

export const AdminPlantDetailSchema = AdminPlantSchema.omit({ gardenCount: true }).extend({
  ...referenceFields,
  gardens: z.array(AdminPlantGardenSchema),
});

const plantColumns = {
  plantName,
  latinName: otherName.optional(),
  commonName: otherName.optional(),
  characteristics: referenceText.optional(),
  careInstructions: referenceText.optional(),
};

export const AdminPlantCreateSchema = z.strictObject({
  ...plantColumns,
  photos: uniquePhotos(NewPhotoSchema).optional(),
});

export const AdminPlantUpdateSchema = z.strictObject({
  plantName: plantName.optional(),
  latinName: otherName.nullish(),
  commonName: otherName.nullish(),
  characteristics: referenceText.nullish(),
  careInstructions: referenceText.nullish(),
  photos: uniquePhotos(z.union([ExistingPhotoSchema, NewPhotoSchema])).optional(),
}).refine((body) => Object.keys(body).length > 0, {
  message: 'At least one field is required',
  path: ['body'],
});

// Keep inline plant creation separate so garden and maintenance submissions
// preserve their existing names-only contract.
const inlineName = z.string().trim().min(1);
const NewPlantSchema = z.strictObject({
  plantName: inlineName,
  latinName: inlineName.optional(),
  commonName: inlineName.optional(),
});

export function plantEntrySchema (extraFields) {
  return z.strictObject({
    plantId: z.uuid().optional(),
    newPlant: NewPlantSchema.optional(),
    ...extraFields,
  }).refine(({ plantId, newPlant }) => !!plantId !== !!newPlant, 'Select an existing plant or explicitly add a new plant');
}

export function distinctPlantEntries (schema, message = 'Duplicate plant') {
  return z.array(schema).superRefine((entries, ctx) => {
    const seen = new Set();
    entries.forEach((entry, index) => {
      // Imported maintenance rows can refer to the same plant in different slots.
      const key = entry.id ? `row:${entry.id}` : entry.plantId ?? JSON.stringify(entry.newPlant);
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [index], message });
      seen.add(key);
    });
  });
}

export async function assertPlantsExist (tx, entries, message) {
  const ids = [...new Set(entries.flatMap(({ plantId }) => plantId ? [plantId] : []))];
  if (ids.length && await tx.plant.count({ where: { id: { in: ids } } }) !== ids.length) {
    throw new ValidationError('plants', message);
  }
}

function isoDate (value) {
  if (value instanceof Date) return value.toISOString();
  return value ?? undefined;
}

/**
 * Format a Prisma Plant row for the public API.
 * Omits internal FKs/cache fields and turns photo rows into asset URLs.
 */
export function formatPlant (plant) {
  if (!plant) return plant;
  return {
    ...formatPlantBase(plant),
    airtableId: plant.airtableId,
    locations: plant.locations,
    numberPlanted: plant.numberPlanted,
  };
}

function formatReferenceFields (plant) {
  return {
    characteristics: plant.characteristics ?? null,
    careInstructions: plant.careInstructions ?? null,
  };
}

export function formatPlantDetail (plant) {
  if (!plant) return plant;
  return { ...formatPlant(plant), ...formatReferenceFields(plant) };
}

export const PLANT_PHOTOS_INCLUDE = {
  photos: { orderBy: { position: 'asc' } },
};

export const ADMIN_PLANT_LIST_INCLUDE = {
  ...PLANT_PHOTOS_INCLUDE,
  _count: { select: { plots: true } },
};

export const ADMIN_PLANT_DETAIL_INCLUDE = {
  ...PLANT_PHOTOS_INCLUDE,
  plots: {
    orderBy: [
      { state: 'asc' },
      { plot: { name: { sort: 'asc', nulls: 'last' } } },
      { plot: { id: 'asc' } },
    ],
    select: {
      state: true,
      plot: {
        select: {
          id: true,
          displayNumber: true,
          name: true,
          streetAddress: true,
          streetCityAddress: true,
          stage: true,
        },
      },
    },
  },
};

function formatPlantBase (plant) {
  return {
    id: plant.id,
    createdAt: isoDate(plant.createdAt),
    plantName: plant.plantName ?? null,
    latinName: plant.latinName ?? null,
    commonName: plant.commonName ?? null,
    photos: formatPlantPhotos(plant.photos),
  };
}

export function formatAdminPlant (plant) {
  if (!plant) return plant;
  return {
    ...formatPlantBase(plant),
    gardenCount: plant._count?.plots ?? 0,
  };
}

export function formatAdminPlantDetail (plant) {
  if (!plant) return plant;
  const gardens = (plant.plots ?? []).map(({ state, plot }) => ({
    plotId: plot.id,
    displayId: formatDisplayId(plot.displayNumber),
    name: plot.name ?? null,
    streetAddress: plot.streetAddress?.trim() || plot.streetCityAddress?.trim() || null,
    stage: plot.stage ?? null,
    state,
  }));

  return {
    ...formatPlantBase(plant),
    ...formatReferenceFields(plant),
    gardens,
  };
}

export function formatPlantPhotos (photos) {
  if (!Array.isArray(photos)) return [];
  return photos.flatMap((row) => {
    const url = assetUrl('plant_photos', row.id, 'file', row.file);
    return url ? [{ id: row.id, url }] : [];
  });
}

/**
 * Persist an ordered list of retained photo ids and new upload tokens.
 */
async function syncPlantPhotos (tx, plantId, photos, copied, removed) {
  try {
    await syncPhotos({
      delegate: tx.plantPhoto,
      table: 'plant_photos',
      field: 'photos',
      parentFk: 'plantId',
      parentId: plantId,
      photos,
      missingPhotoMessage: 'Photo does not belong to this plant',
      assetOptions: {
        retainUpload: true,
        onCopyTarget: key => copied.push(key),
        onRemoveTarget: key => removed.push(key),
      },
    });
  } catch (error) {
    if (['NoSuchKey', 'NotFound'].includes(error.name)) {
      throw new ValidationError('photos', 'This photo is missing. Reattach it or continue without a photo.');
    }
    throw error;
  }
}

async function updatePlant (tx, id, body) {
  const existing = await tx.plant.findUnique({ where: { id }, select: { plantName: true } });
  if (!existing) return null;
  const data = plantFieldsFromBody(body);
  const name = plantName.safeParse(data.plantName ?? existing.plantName);
  if (!name.success) throw new ValidationError('plantName', name.error.issues[0].message);
  // A gallery-only edit has no scalar changes to trigger Prisma's @updatedAt.
  if (!Object.keys(data).length) data.updatedAt = new Date();
  return tx.plant.update({ where: { id }, data });
}

export async function savePlant (prisma, log, body, id) {
  const copied = [];
  const removed = [];
  let callbackCompleted = false;
  let record;
  try {
    record = await prisma.$transaction(async (tx) => {
      const plant = id ? await updatePlant(tx, id, body) : await createPlant(tx, body);
      if (!plant) return null;
      if (body.photos !== undefined) await syncPlantPhotos(tx, plant.id, body.photos, copied, removed);
      const saved = await findPlantById(tx, plant.id, ADMIN_PLANT_DETAIL_INCLUDE);
      callbackCompleted = true;
      return saved;
    }, { timeout: 60000 });
  } catch (error) {
    await cleanupFailedPhotoCopies(copied, log, { error, callbackCompleted });
    throw error;
  }
  if (record && body.photos) {
    const staged = body.photos.flatMap(({ upload }) => upload ? ['_uploads/' + upload] : []);
    await cleanupPhotoObjects([...staged, ...removed], log);
  }
  return record;
}

/**
 * Look up a Plant by Postgres UUID.
 */
export function findPlantById (prisma, id, include = PLANT_PHOTOS_INCLUDE) {
  return prisma.plant.findUnique({
    where: { id },
    include,
  });
}

export function createPlant (prisma, body) {
  return prisma.plant.create({
    data: { airtableId: `pg_${crypto.randomUUID()}`, ...plantFieldsFromBody(body) },
  });
}

/**
 * Pick writable Plant columns from a request body.
 */
function plantFieldsFromBody (body) {
  const data = {};
  for (const key of Object.keys(plantColumns)) {
    if (body[key] !== undefined) data[key] = body[key];
  }
  return data;
}
