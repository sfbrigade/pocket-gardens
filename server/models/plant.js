import crypto from 'node:crypto';
import { z } from 'zod';

import { transactionRolledBack } from '#lib/transaction.js';
import { cleanupPhotoObjects, runPhotoHandlers, syncPhotos } from '#lib/photos.js';
import { ExistingPhotoSchema, NewPhotoSchema, uniquePhotos } from '#lib/upload-policy.js';
import { ValidationError } from '#lib/validation-error.js';
import PlantPhoto from '#models/plant-photo.js';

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
const numberPlanted = z.number().int().nonnegative().max(2147483647);

export const PlantPhotoSchema = z.strictObject({
  id: z.string().uuid(),
  url: z.string(),
});

export const PlantSchema = z.object({
  id: z.string().uuid(),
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
  plotId: z.string().uuid(),
  name: z.string().nullable(),
  streetAddress: z.string().nullable(),
  stage: z.string().nullable(),
  state: z.enum(['planned', 'current']),
});

export const AdminPlantSchema = z.strictObject({
  id: z.string().uuid(),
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

export const PlantCreateFieldsSchema = z.strictObject({
  plantName,
  latinName: otherName.optional(),
  commonName: otherName.optional(),
  characteristics: referenceText.optional(),
  careInstructions: referenceText.optional(),
  locations: referenceText.optional(),
  numberPlanted: numberPlanted.optional(),
  photos: uniquePhotos(NewPhotoSchema).optional(),
});

export const PlantUpdateFieldsSchema = z.strictObject({
  plantName: plantName.optional(),
  latinName: otherName.nullish(),
  commonName: otherName.nullish(),
  characteristics: referenceText.nullish(),
  careInstructions: referenceText.nullish(),
  locations: referenceText.nullish(),
  numberPlanted: numberPlanted.nullish(),
  photos: uniquePhotos(z.union([ExistingPhotoSchema, NewPhotoSchema])).optional(),
}).refine((body) => Object.keys(body).length > 0, {
  message: 'At least one field is required',
  path: ['body'],
});

// Inline creation in garden and maintenance submissions has its own names-only contract.
const inlineName = z.string().trim().min(1);
const NewPlantSchema = z.strictObject({
  plantName: inlineName,
  latinName: inlineName.optional(),
  commonName: inlineName.optional(),
});

export function plantEntrySchema (extraFields) {
  return z.strictObject({
    plantId: z.string().uuid().optional(),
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

const PLANT_BODY_FIELDS = [
  'plantName',
  'latinName',
  'commonName',
  'characteristics',
  'careInstructions',
  'locations',
  'numberPlanted',
];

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
    id: plant.id,
    airtableId: plant.airtableId,
    createdAt: isoDate(plant.createdAt),
    plantName: plant.plantName,
    latinName: plant.latinName,
    commonName: plant.commonName,
    locations: plant.locations,
    numberPlanted: plant.numberPlanted,
    photos: formatPlantPhotos(plant.photos),
  };
}

function formatReferenceFields (plant) {
  return {
    characteristics: plant.characteristics ?? null,
    careInstructions: plant.careInstructions ?? null,
  };
}

export function formatPlantDetail (plant) {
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
          name: true,
          streetAddress: true,
          streetCityAddress: true,
          stage: true,
        },
      },
    },
  },
};

function formatAdminPlantBase (plant) {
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
    ...formatAdminPlantBase(plant),
    gardenCount: plant._count?.plots ?? 0,
  };
}

export function formatAdminPlantDetail (plant) {
  if (!plant) return plant;
  const gardens = (plant.plots ?? []).map(({ state, plot }) => ({
    plotId: plot.id,
    name: plot.name ?? null,
    streetAddress: plot.streetAddress?.trim() || plot.streetCityAddress?.trim() || null,
    stage: plot.stage ?? null,
    state,
  }));

  return {
    ...formatAdminPlantBase(plant),
    ...formatReferenceFields(plant),
    gardens,
  };
}

function formatPlantPhotos (photos) {
  if (!Array.isArray(photos)) return [];
  return photos.flatMap((row) => {
    const url = new PlantPhoto(row).fileUrl;
    return url ? [{ id: row.id, url }] : [];
  });
}

/**
 * Persist an ordered list of retained photo ids and new upload tokens.
 */
async function syncPlantPhotos (tx, plantId, photos, copied, removed) {
  const handlers = await syncPhotos({
    delegate: tx.plantPhoto,
    PhotoClass: PlantPhoto,
    parentFk: 'plantId',
    parentId: plantId,
    photos,
    missingPhotoMessage: 'Photo does not belong to this plant',
    assetOptions: { retainUpload: true, onCopyTarget: key => copied.push(key) },
    onRemoveTarget: key => removed.push(key),
  });
  try {
    await runPhotoHandlers(handlers);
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
  if (!(data.plantName ?? existing.plantName)?.trim()) {
    throw new ValidationError('plantName', 'Enter a plant name.');
  }
  // Prisma only touches updatedAt for nonempty updates, including gallery-only saves.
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
      const saved = await findPlantById(tx, plant.id);
      callbackCompleted = true;
      return saved;
    }, { timeout: 60000 });
  } catch (error) {
    if (!callbackCompleted || transactionRolledBack(error)) {
      await cleanupPhotoObjects(copied, log);
    } else {
      log.warn({ err: error, id, copied }, 'Plant commit outcome is uncertain. Retaining photo objects.');
    }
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
export function plantFieldsFromBody (body = {}) {
  const data = {};
  for (const key of PLANT_BODY_FIELDS) {
    if (body[key] !== undefined) data[key] = body[key];
  }
  return data;
}
