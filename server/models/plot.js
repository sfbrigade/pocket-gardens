import { errorCodes } from 'fastify';
import { z } from 'zod';

import { parseMapCoordinates } from '#lib/airtable-schema.js';
import { today as maintenanceToday } from '#lib/maintenance-policy.js';
import { firstPlantedIssue, PLOT_STAGES } from '#lib/plot-lifecycle.js';
import { plotEditorFields } from '#lib/plot-editing.js';
import { runPhotoHandlers, syncPhotos } from '#lib/photos.js';
import { UploadFilenameSchema } from '#lib/upload-policy.js';
import PlotPhoto from '#models/plot-photo.js';
import { PlotPlantsInputSchema, PlotPlantSchema } from '#models/plot-plant.js';
import { CarerUserIdsSchema } from '#models/plot-carer.js';

export const PlotStageSchema = z.enum(PLOT_STAGES);
export const PermissionStatusSchema = z.enum(['unknown', 'needed', 'progress', 'confirmed', 'not_required', 'not_granted']);
const SunExposureSchema = z.enum(['Full sun', 'Partial sun', 'Shade', 'Unknown']);

export const PlotSchema = z.strictObject({
  id: z.string(),
  createdTime: z.string(),
  Latitude: z.number().optional().nullable(),
  Longitude: z.number().optional().nullable(),
  stage: PlotStageSchema.optional().nullable(),
  'Bed Type': z.string().optional().nullable(),
  'Pocket Garden Name': z.string().optional().nullable(),
  'Street Address': z.string().optional().nullable(),
  'Street City Address (for Maps)': z.string().optional(),
  'Map Coordinates': z.string().optional().nullable(),
  'Location Description': z.string().optional(),
  Photos: z.array(z.string()).optional(),
});

export const PlotDetailSchema = PlotSchema.extend({
  'Soil Type': z.string().optional(),
  'Bed ID': z.string().optional(),
  'Visit Interval (Days)': z.number().optional(),
  'Est. Area (Sq. Ft)': z.number().optional(),
  permissionStatus: PermissionStatusSchema.nullable(),
  permissionAdditionalNote: z.string().nullable(),
  gardenCareNote: z.string().nullable(),
  sunExposure: SunExposureSchema.nullable(),
  environmentalNotes: z.string().nullable(),
  firstPlanted: z.iso.date().nullable(),
  latestVisitDate: z.iso.date().nullable(),
  Alert: z.string().optional(),
  'Next Visit': z.string().optional(),
  assignedVolunteers: z.array(z.strictObject({ id: z.string().uuid(), displayName: z.string() })),
  plants: z.array(PlotPlantSchema),
});

export const PlotEditorSchema = PlotDetailSchema.extend({
  editableFields: z.array(z.enum(plotEditorFields)),
  staffPermissionNotes: z.string().nullable().optional(),
});

export const PlotFieldsSchema = z.strictObject({
  Latitude: z.number().min(-90).max(90).optional(),
  Longitude: z.number().min(-180).max(180).optional(),
  stage: PlotStageSchema.optional(),
  permissionStatus: PermissionStatusSchema.optional(),
  permissionAdditionalNote: z.string().trim().optional(),
  staffPermissionNotes: z.string().trim().optional(),
  gardenCareNote: z.string().trim().optional(),
  sunExposure: SunExposureSchema.optional(),
  environmentalNotes: z.string().trim().optional(),
  firstPlanted: z.iso.date().nullable().optional(),
  'Bed Type': z.string().optional(),
  'Pocket Garden Name': z.string().trim().optional(),
  'Street Address': z.string().trim().optional(),
  'Street City Address (for Maps)': z.string().trim().optional(),
  'Map Coordinates': z.string().optional(),
  'Soil Type': z.string().optional(),
  'Bed ID': z.string().optional(),
  'Visit Interval (Days)': z.number().int().optional(),
  'Est. Area (Sq. Ft)': z.number().nonnegative().optional(),
  'Location Description': z.string().trim().optional(),
  Photos: z.array(UploadFilenameSchema).optional(),
});

export const PlotCreateSchema = PlotFieldsSchema.extend({
  submissionId: z.string().uuid().optional(),
  plants: PlotPlantsInputSchema.optional(),
  carerUserIds: CarerUserIdsSchema.optional(),
  stage: z.enum(['potential', 'preparing', 'active']).default('potential'),
  permissionStatus: PermissionStatusSchema.default('unknown'),
  'Location Description': z.string().trim().min(1, 'Describe exactly where the plot is'),
}).superRefine((body, ctx) => {
  const parsed = parseMapCoordinates(body['Map Coordinates']);
  const latitude = body.Latitude ?? parsed.latitude;
  const longitude = body.Longitude ?? parsed.longitude;
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90) {
    ctx.addIssue({ code: 'custom', path: ['Latitude'], message: 'Set a valid map latitude' });
  }
  if (!Number.isFinite(longitude) || Math.abs(longitude) > 180) {
    ctx.addIssue({ code: 'custom', path: ['Longitude'], message: 'Set a valid map longitude' });
  }
  if (body.stage === 'potential' && body.plants?.length) {
    ctx.addIssue({ code: 'custom', path: ['plants'], message: 'Plants are recorded for preparing or active gardens' });
  }
  const issue = firstPlantedIssue(body.stage, body.firstPlanted);
  if (issue) ctx.addIssue(issue);
});

export const PlotUpdateSchema = PlotFieldsSchema.extend({
  expectedStage: PlotStageSchema.optional(),
  expectedValues: z.partialRecord(z.enum(plotEditorFields), z.string().nullable()).optional(),
}).refine(({ expectedStage, expectedValues, ...changes }) => Object.keys(changes).length > 0, {
  message: 'At least one field is required',
  path: ['body'],
}).refine((body) => body.expectedStage === undefined || (body.stage !== undefined && Object.keys(body).length === 2), {
  message: 'Expected stage can only be used with a stage-only update',
  path: ['expectedStage'],
}).refine(({ expectedValues, ...changes }) => expectedValues === undefined || (
  Object.keys(changes).length > 0 && Object.keys(changes).every((field) => Object.hasOwn(expectedValues, field)) &&
  Object.keys(expectedValues).length === Object.keys(changes).length
), {
  message: 'Expected values must match the fields being updated',
  path: ['expectedValues'],
});

export function allowsAnonymousPlotCreation (env = process.env) {
  return env.NODE_ENV === 'development' && env.ALLOW_ANONYMOUS_PLOT_SUBMISSION === 'true';
}

/**
 * Format a Prisma Plot row for the public API.
 * `id` remains the Airtable record id for transition compatibility.
 * API-created plots use a synthetic `pg_<uuid>` airtableId.
 */
export function formatPlotSummary (plot) {
  if (!plot) return plot;
  const createdTime = plot.createdAt instanceof Date
    ? plot.createdAt.toISOString()
    : (plot.createdTime || plot.createdAt);
  return {
    id: plot.airtableId || plot.id,
    createdTime,
    Latitude: plot.latitude ?? undefined,
    Longitude: plot.longitude ?? undefined,
    stage: plot.stage ?? null,
    'Bed Type': plot.bedType ?? undefined,
    'Pocket Garden Name': plot.name ?? undefined,
    'Street Address': plot.streetAddress ?? undefined,
    'Street City Address (for Maps)': plot.streetCityAddress ?? undefined,
    'Map Coordinates': plot.mapCoordinates ?? undefined,
    'Location Description': plot.locationDescription ?? undefined,
    Photos: formatPlotPhotos(plot.photos),
  };
}

export function formatPlot (plot) {
  if (!plot) return plot;
  const latestVisit = plot.maintenanceRecords?.[0]?.date;
  return {
    ...formatPlotSummary(plot),
    'Soil Type': plot.soilType ?? undefined,
    'Bed ID': plot.bedId ?? undefined,
    'Visit Interval (Days)': plot.visitIntervalDays ?? undefined,
    'Est. Area (Sq. Ft)': plot.estAreaSqFt ?? undefined,
    permissionStatus: plot.permissionStatus ?? null,
    permissionAdditionalNote: plot.permissionAdditionalNote ?? null,
    gardenCareNote: plot.gardenCareNote ?? null,
    sunExposure: plot.sunExposure ?? null,
    environmentalNotes: plot.environmentalNotes ?? null,
    firstPlanted: plot.originalPlantDate ? new Date(plot.originalPlantDate).toISOString().slice(0, 10) : null,
    latestVisitDate: latestVisit ? latestVisit.toISOString().slice(0, 10) : null,
    Alert: plot.alert ?? undefined,
    'Next Visit': plot.nextVisit ?? undefined,
    assignedVolunteers: (plot.assignedVolunteers ?? []).map(({ person }) => ({
      id: person.id,
      displayName: person.user
        ? [person.user.firstName, person.user.lastName].join(' ')
        : person.name || [person.firstName, person.lastName].filter(Boolean).join(' ') || 'Volunteer',
    })),
    plants: (plot.plants ?? []).map(({ plant, quantity, notes, state }) => ({
      plantId: plant.id,
      plantName: plant.plantName,
      commonName: plant.commonName,
      latinName: plant.latinName,
      quantity,
      notes,
      state,
    })),
  };
}

export const PLOT_PHOTOS_INCLUDE = {
  photos: { orderBy: { position: 'asc' } },
};

export function plotDetailInclude () {
  return {
    ...PLOT_PHOTOS_INCLUDE,
    maintenanceRecords: {
      // Legacy imports can contain future dates. History keeps those records visible.
      where: { deletedAt: null, date: { lte: new Date(`${maintenanceToday()}T23:59:59.999Z`) } },
      orderBy: { date: 'desc' },
      take: 1,
      select: { date: true },
    },
    plants: { orderBy: { id: 'asc' }, include: { plant: true } },
    assignedVolunteers: {
      orderBy: { personId: 'asc' },
      include: { person: { select: { id: true, name: true, firstName: true, lastName: true, user: { select: { firstName: true, lastName: true } } } } },
    },
  };
}

function formatPlotPhotos (photos) {
  if (!Array.isArray(photos) || photos.length === 0) return undefined;
  const urls = photos.map((row) => new PlotPhoto(row).fileUrl).filter(Boolean);
  return urls.length ? urls : undefined;
}

/**
 * Persist a Photos filename list with setAsset, then reload the plot with photos.
 */
export async function syncPlotPhotos (tx, plotId, filenames, assetOptions) {
  const handlers = await syncPhotos({
    delegate: tx.plotPhoto,
    PhotoClass: PlotPhoto,
    parentFk: 'plotId',
    parentId: plotId,
    filenames,
    assetOptions,
  });
  await runPhotoHandlers(handlers);
}

export function reloadPlotDetails (tx, id) {
  return tx.plot.findUnique({
    where: { id },
    include: plotDetailInclude(),
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid (value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * Look up a Plot by public id (Airtable record id or internal UUID).
 */
export function findPlotByPublicId (prisma, id, { select, include } = {}) {
  return prisma.plot.findFirst({
    where: {
      OR: [
        { airtableId: id },
        ...(isUuid(id) ? [{ id }] : []),
      ],
    },
    ...(select ? { select } : { include: include === undefined ? plotDetailInclude() : include }),
  });
}

/**
 * Map Airtable-shaped request body fields onto Prisma Plot columns.
 */
export function plotFieldsFromBody (body = {}, existing) {
  const data = {};
  if (body.stage !== undefined) data.stage = body.stage;
  if (body.permissionStatus !== undefined) data.permissionStatus = body.permissionStatus;
  if (body.permissionAdditionalNote !== undefined) data.permissionAdditionalNote = body.permissionAdditionalNote;
  if (body.staffPermissionNotes !== undefined) data.staffPermissionNotes = body.staffPermissionNotes;
  if (body.gardenCareNote !== undefined) data.gardenCareNote = body.gardenCareNote;
  if (body.sunExposure !== undefined) data.sunExposure = body.sunExposure;
  if (body.environmentalNotes !== undefined) data.environmentalNotes = body.environmentalNotes;
  if (body.firstPlanted !== undefined) {
    const issue = firstPlantedIssue(body.stage ?? existing?.stage, body.firstPlanted);
    if (issue) throw invalidPlotField(issue.path[0], issue.message);
    data.originalPlantDate = body.firstPlanted ? new Date(`${body.firstPlanted}T00:00:00.000Z`) : null;
  }
  if (body['Bed Type'] !== undefined) data.bedType = body['Bed Type'];
  if (body['Pocket Garden Name'] !== undefined) data.name = body['Pocket Garden Name'];
  if (body['Street Address'] !== undefined) data.streetAddress = body['Street Address'];
  if (body['Street City Address (for Maps)'] !== undefined) {
    data.streetCityAddress = body['Street City Address (for Maps)'];
  }
  if (body['Map Coordinates'] !== undefined) data.mapCoordinates = body['Map Coordinates'];
  if (body['Soil Type'] !== undefined) data.soilType = body['Soil Type'];
  if (body['Bed ID'] !== undefined) data.bedId = body['Bed ID'];
  if (body['Visit Interval (Days)'] !== undefined) data.visitIntervalDays = body['Visit Interval (Days)'];
  if (body['Est. Area (Sq. Ft)'] !== undefined) data.estAreaSqFt = body['Est. Area (Sq. Ft)'];
  if (body['Location Description'] !== undefined) data.locationDescription = body['Location Description'];

  let latitude = body.Latitude;
  let longitude = body.Longitude;
  if ((latitude === undefined || longitude === undefined) && body['Map Coordinates']) {
    const parsed = parseMapCoordinates(body['Map Coordinates']);
    // Only apply parsed coords when both parse successfully; never write null from a bad string.
    if (parsed.latitude != null && parsed.longitude != null) {
      if (latitude === undefined) latitude = parsed.latitude;
      if (longitude === undefined) longitude = parsed.longitude;
    }
  }
  if (latitude !== undefined) data.latitude = latitude;
  if (longitude !== undefined) data.longitude = longitude;

  if (data.mapCoordinates == null && latitude != null && longitude != null) {
    data.mapCoordinates = `${latitude}, ${longitude}`;
  }

  return data;
}

function invalidPlotField (path, message) {
  const error = errorCodes.FST_ERR_VALIDATION();
  error.validation = [{ params: { issue: { path: [path], message } } }];
  return error;
}

export function buildViewportWhere ({ north, south, east, west }) {
  return {
    latitude: { gte: south, lte: north },
    longitude: { gte: west, lte: east },
  };
}

export default {
  PlotSchema,
  PlotFieldsSchema,
  formatPlot,
  formatPlotSummary,
  findPlotByPublicId,
  isUuid,
  plotFieldsFromBody,
  buildViewportWhere,
  PLOT_PHOTOS_INCLUDE,
  syncPlotPhotos,
  reloadPlotDetails,
};
