import { visibleMaintenancePlotWhere } from '#lib/plot-lifecycle.js';
import { z } from 'zod';

import { assetUrl } from '#lib/assets.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { activities, canViewSensitiveMaintenance, maintenanceDetailsWhere, observations, sensitivePublicSummary, today } from '#lib/maintenance-policy.js';
import { offsetPaginationFields } from '#lib/offset-pagination.js';
import { syncPhotos } from '#lib/photos.js';
import { ExistingPhotoSchema, NewPhotoSchema, uniquePhotos } from '#lib/upload-policy.js';
import { ValidationError } from '#lib/validation-error.js';
import { assertPlantsExist, createPlant, distinctPlantEntries, plantEntrySchema } from '#models/plant.js';
import { derivePersonDisplayName } from '#models/person.js';

const DateSchema = z.iso.date({ error: 'Invalid date' });
const PlantQuantitySchema = z.number().int().positive().max(2147483647);
const distinctOptions = (schema) => z.array(schema).refine(
  (values) => new Set(values).size === values.length,
  'Choose each option once'
);
const ObservationsSchema = distinctOptions(z.enum(observations)).refine(
  (values) => !values.includes('Nothing stood out') || values.length === 1,
  'Nothing stood out cannot be combined with other observations'
);

const PlantInputSchema = plantEntrySchema({ quantity: PlantQuantitySchema.optional() });

const ExistingPlantRowSchema = z.strictObject({
  id: z.uuid(),
  quantity: PlantQuantitySchema.nullable().optional(),
});

export const MaintenanceRecordPhotoSchema = z.strictObject({
  id: z.uuid(),
  url: z.string(),
});

export const MaintenanceRecordPlantSchema = z.strictObject({
  id: z.uuid(),
  plantId: z.uuid(),
  name: z.string().nullable(),
  quantity: z.number().int().nullable(),
});

export const MaintenanceRecordSchema = z.strictObject({
  id: z.uuid(),
  observations: z.array(z.string()),
  credit: z.string(),
  publicSummary: z.string().nullable(),
  staffOnly: z.boolean().optional(),
  authorRole: z.enum(['staff', 'carer', 'community']),
  version: z.number().int(),
  editedAt: z.iso.datetime().nullable(),
  date: DateSchema.nullable(),
  activity: z.array(z.string()),
  notes: z.string().nullable(),
  planting: z.string().nullable(),
  estNextVisit: DateSchema.nullable(),
  plotId: z.uuid().nullable(),
  plotDisplayId: DisplayIdSchema.nullable(),
  plotName: z.string().nullable(),
  plotStreetAddress: z.string().nullable(),
  volunteerId: z.uuid().nullable(),
  plants: z.array(MaintenanceRecordPlantSchema),
  photos: z.array(MaintenanceRecordPhotoSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const MaintenanceRecordCreateSchema = z.strictObject({
  submissionId: z.uuid(),
  date: DateSchema.refine((value) => value <= today(), 'Choose a date no later than today'),
  activity: distinctOptions(z.enum(activities)).default([]),
  observations: ObservationsSchema.default([]),
  plotId: z.string().min(1).max(100),
  notes: z.string().nullable().optional(),
  planting: z.string().nullable().optional(),
  estNextVisit: DateSchema.nullable().optional(),
  plants: distinctPlantEntries(PlantInputSchema).optional(),
  photos: uniquePhotos(NewPhotoSchema).max(4).optional(),
}).refine(hasMaintenanceContent, {
  path: ['notes'], message: 'Add an activity, observation, plant, photo, or note',
});

export function hasMaintenanceContent (body) {
  return !!(body.activity?.length || body.observations?.length || body.plants?.length || body.photos?.length || body.notes?.trim());
}

export const MaintenanceRecordUpdateSchema = z.strictObject({
  version: z.number().int().positive(),
  mutationId: z.uuid(),
  date: DateSchema.refine((value) => value <= today(), 'Choose a date no later than today').optional(),
  activity: distinctOptions(z.string().trim().min(1)).optional(),
  observations: ObservationsSchema.optional(),
  notes: z.string().nullable().optional(),
  planting: z.string().nullable().optional(),
  estNextVisit: DateSchema.nullable().optional(),
  plants: distinctPlantEntries(z.union([ExistingPlantRowSchema, PlantInputSchema])).optional(),
  photos: uniquePhotos(z.union([ExistingPhotoSchema, NewPhotoSchema])).optional(),
}).refine((body) => Object.keys(body).some((key) => !['version', 'mutationId'].includes(key)), {
  message: 'At least one changed field is required', path: ['body'],
});

export const MaintenanceRecordListQuerySchema = z.strictObject({
  ...offsetPaginationFields(),
  plotId: z.union([z.uuid(), DisplayIdSchema, z.string().regex(/^rec[A-Za-z0-9]+$/i), z.templateLiteral(['pg_', z.uuid()])]).optional(),
  volunteerId: z.uuid().optional(),
  from: DateSchema.optional(),
  to: DateSchema.optional(),
}).refine(({ from, to }) => !from || !to || from <= to, {
  message: 'from must be on or before to',
  path: ['from'],
});

export const PlotPhotosResponseSchema = z.strictObject({
  visits: z.array(MaintenanceRecordSchema.pick({ id: true, date: true, credit: true, photos: true })),
});

export const maintenanceHistoryOrder = [
  { date: { sort: 'desc', nulls: 'last' } },
  { id: 'asc' },
];

const recordFields = {
  id: true,
  observations: true,
  creditKind: true,
  version: true,
  editedAt: true,
  volunteer: { select: { firstName: true, lastName: true } },
  date: true,
  activity: true,
  notes: true,
  planting: true,
  estNextVisit: true,
  plotId: true,
  plot: {
    select: {
      displayNumber: true,
      name: true,
      streetAddress: true,
      stage: true,
    },
  },
  volunteerId: true,
  createdAt: true,
  updatedAt: true,
};

// Prisma loads relations separately. A staff edit may restrict the visit between reads.
export function maintenanceRecordSelect (viewer) {
  const visible = canViewSensitiveMaintenance(viewer) ? {} : { maintenanceRecord: maintenanceDetailsWhere(viewer) };
  return {
    ...recordFields,
    photos: {
      where: { ...visible, pendingRemovalAt: null },
      orderBy: { position: 'asc' },
      select: { id: true, file: true },
    },
    plants: {
      where: visible,
      orderBy: { slot: 'asc' },
      select: { id: true, plantId: true, quantity: true, plant: { select: { plantName: true, commonName: true, latinName: true } } },
    },
  };
}

function formatDate (date) {
  return date ? new Date(date).toISOString().slice(0, 10) : null;
}

function formatTimestamp (date) {
  return date instanceof Date ? date.toISOString() : date;
}

function maintenanceCredit ({ creditKind, volunteer }) {
  if (creditKind === 'admin') return { credit: 'Pocket Gardens team', authorRole: 'staff' };
  if (creditKind === 'carer') return { credit: 'Community contributor', authorRole: 'carer' };
  if (creditKind === 'community') return { credit: 'Community contributor', authorRole: 'community' };
  if (creditKind === 'anonymous') return { credit: 'Anonymous', authorRole: 'community' };
  return { credit: derivePersonDisplayName(volunteer, 'Contributor'), authorRole: 'community' };
}

function formatVisitPhotos (photos) {
  return photos.flatMap((row) => {
    const url = assetUrl('maintenance_record_photos', row.id, 'file', row.file);
    return url ? [{ id: row.id, url }] : [];
  });
}

export async function findPlotPhotoVisits (prisma, plotId, viewer) {
  const { id, date, creditKind, volunteer, photos } = maintenanceRecordSelect(viewer);
  const records = await prisma.maintenanceRecord.findMany({
    where: {
      plotId,
      ...maintenanceDetailsWhere(viewer),
      ...visibleMaintenancePlotWhere(viewer),
      photos: { some: { pendingRemovalAt: null, file: { not: null } } },
    },
    select: { id, date, creditKind, volunteer, photos },
    orderBy: maintenanceHistoryOrder,
  });
  return records.map(record => ({
    id: record.id,
    date: formatDate(record.date),
    credit: maintenanceCredit(record).credit,
    photos: formatVisitPhotos(record.photos),
  })).filter(visit => visit.photos.length);
}

export function formatMaintenanceRecord (record, viewer = null) {
  if (!record) return record;
  const staff = canViewSensitiveMaintenance(viewer);
  const summary = sensitivePublicSummary(record.observations);
  const publicSummary = staff ? null : summary;
  const metadata = {
    id: record.id,
    ...maintenanceCredit(record),
    publicSummary,
    ...(staff && { staffOnly: summary !== null }),
    version: record.version,
    editedAt: record.editedAt ? formatTimestamp(record.editedAt) : null,
    date: formatDate(record.date),
    plotId: record.plotId,
    plotDisplayId: record.plot?.displayNumber ? formatDisplayId(record.plot.displayNumber) : null,
    plotName: record.plot?.name ?? null,
    plotStreetAddress: record.plot?.streetAddress ?? null,
    volunteerId: publicSummary ? null : record.volunteerId,
    createdAt: formatTimestamp(record.createdAt),
    updatedAt: formatTimestamp(record.updatedAt),
  };
  if (publicSummary) {
    return { ...metadata, observations: [], activity: [], notes: null, planting: null, estNextVisit: null, plants: [], photos: [] };
  }
  return {
    ...metadata,
    observations: record.observations,
    activity: record.activity,
    notes: record.notes,
    planting: record.planting,
    estNextVisit: formatDate(record.estNextVisit),
    plants: record.plants.map(({ id, plantId, quantity, plant }) => ({ id, plantId, quantity, name: plant?.plantName || plant?.commonName || plant?.latinName || null })),
    photos: formatVisitPhotos(record.photos),
  };
}

export function findMaintenanceRecordById (prisma, id, viewer) {
  return prisma.maintenanceRecord.findFirst({
    where: { id, deletedAt: null, ...visibleMaintenancePlotWhere(viewer) },
    select: maintenanceRecordSelect(viewer),
  });
}

export function maintenanceRecordFieldsFromBody (body) {
  const data = {};
  for (const field of ['activity', 'observations', 'notes', 'planting']) {
    if (body[field] !== undefined) data[field] = body[field];
  }
  if (body.date !== undefined) data.date = new Date(`${body.date}T00:00:00.000Z`);
  if (body.estNextVisit !== undefined) {
    data.estNextVisit = body.estNextVisit === null
      ? null
      : new Date(`${body.estNextVisit}T00:00:00.000Z`);
  }
  return data;
}

export async function syncMaintenanceRecordPlants (tx, recordId, plants, existing = []) {
  await assertPlantsExist(tx, plants, 'Plant not found');
  const existingById = new Map(existing.map((row) => [row.id, row]));
  const retainedPlantIds = new Set();
  for (const { id } of plants) {
    if (!id) continue;
    const row = existingById.get(id);
    if (!row) throw new ValidationError('plants', 'Plant row does not belong to this maintenance record');
    retainedPlantIds.add(row.plantId);
  }

  const rows = [];
  for (const [index, entry] of plants.entries()) {
    const slot = index + 1;
    if (entry.id) {
      const row = existingById.get(entry.id);
      const quantity = entry.quantity === undefined ? row.quantity : entry.quantity;
      rows.push({ id: row.id, maintenanceRecordId: recordId, plantId: row.plantId, quantity, slot });
      continue;
    }
    if (retainedPlantIds.has(entry.plantId)) throw new ValidationError('plants', 'Duplicate plant');
    const plantId = entry.plantId || (await createPlant(tx, entry.newPlant)).id;
    rows.push({ maintenanceRecordId: recordId, plantId, quantity: entry.quantity, slot });
  }
  await tx.maintenanceRecordPlant.deleteMany({ where: { maintenanceRecordId: recordId } });
  if (rows.length) await tx.maintenanceRecordPlant.createMany({ data: rows });
}

export async function syncMaintenanceRecordPhotos (tx, recordId, photos, assetOptions) {
  await syncPhotos({
    delegate: tx.maintenanceRecordPhoto,
    table: 'maintenance_record_photos',
    field: 'photos',
    parentFk: 'maintenanceRecordId',
    parentId: recordId,
    photos,
    assetOptions,
  });
}
