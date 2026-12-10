import crypto from 'node:crypto';
import { z } from 'zod';

import { runPhotoHandlers, syncPhotos } from '#lib/photos.js';
import { ExistingPhotoSchema, NewPhotoSchema, uniquePhotos } from '#lib/upload-policy.js';
import PlantPhoto from '#models/plant-photo.js';

const NameSchema = z.string().trim().min(1);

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

export const AdminPlantGardenSchema = z.strictObject({
  plotId: z.string(),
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
  gardens: z.array(AdminPlantGardenSchema),
});

export const PlantCreateFieldsSchema = z.strictObject({
  plantName: NameSchema,
  latinName: NameSchema.optional(),
  commonName: NameSchema.optional(),
  locations: NameSchema.optional(),
  numberPlanted: z.number().int().nonnegative().optional(),
  photos: uniquePhotos(NewPhotoSchema).optional(),
});

export const PlantUpdateFieldsSchema = z.strictObject({
  plantName: NameSchema.nullable().optional(),
  latinName: NameSchema.nullable().optional(),
  commonName: NameSchema.nullable().optional(),
  locations: NameSchema.nullable().optional(),
  numberPlanted: z.number().int().nonnegative().nullable().optional(),
  photos: uniquePhotos(z.union([ExistingPhotoSchema, NewPhotoSchema])).optional(),
}).refine((body) => Object.keys(body).length > 0, {
  message: 'At least one field is required',
  path: ['body'],
});

const PLANT_BODY_FIELDS = [
  'plantName',
  'latinName',
  'commonName',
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
    select: {
      state: true,
      plot: {
        select: {
          id: true,
          airtableId: true,
          name: true,
          streetAddress: true,
          streetCityAddress: true,
          stage: true,
        },
      },
    },
  },
};

function compareAdminPlantGardens (a, b) {
  const byState = (a.state === 'current' ? 0 : 1) - (b.state === 'current' ? 0 : 1);
  if (byState !== 0) return byState;
  const aName = a.name?.trim().toLowerCase() || '';
  const bName = b.name?.trim().toLowerCase() || '';
  if (aName !== bName) {
    if (!aName) return 1;
    if (!bName) return -1;
    return aName < bName ? -1 : 1;
  }
  return a.plotId < b.plotId ? -1 : a.plotId > b.plotId ? 1 : 0;
}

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

/**
 * Format a Prisma Plant row for the staff Plant Library list.
 */
export function formatAdminPlant (plant) {
  if (!plant) return plant;
  return {
    ...formatAdminPlantBase(plant),
    gardenCount: plant._count?.plots ?? 0,
  };
}

/**
 * Format a Prisma Plant row for the staff Plant Library detail view.
 */
export function formatAdminPlantDetail (plant) {
  if (!plant) return plant;
  const gardens = (plant.plots ?? [])
    .map(({ state, plot }) => ({
      plotId: plot.airtableId || plot.id,
      name: plot.name ?? null,
      streetAddress: plot.streetAddress?.trim() || plot.streetCityAddress?.trim() || null,
      stage: plot.stage ?? null,
      state,
    }))
    .sort(compareAdminPlantGardens);

  return {
    ...formatAdminPlantBase(plant),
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
export async function syncPlantPhotos (tx, plantId, photos) {
  const handlers = await syncPhotos({
    delegate: tx.plantPhoto,
    PhotoClass: PlantPhoto,
    parentFk: 'plantId',
    parentId: plantId,
    photos,
  });
  await runPhotoHandlers(handlers);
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
