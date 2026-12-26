import { z } from 'zod';
import { ValidationError } from '#lib/validation-error.js';

import { parseMapCoordinates } from '#lib/airtable-schema.js';
import { DisplayIdSchema, formatDisplayId, parseDisplayId } from '#lib/plot-display-id.js';
import { today as maintenanceToday } from '#lib/maintenance-policy.js';
import { firstPlantedIssue, PLOT_STAGES } from '#lib/plot-lifecycle.js';
import { plotEditorFields } from '#lib/plot-editing.js';
import { assetUrl } from '#lib/assets.js';
import { syncPhotos } from '#lib/photos.js';
import { UploadFilenameSchema } from '#lib/upload-policy.js';
import { PlotPlantsInputSchema, PlotPlantSchema } from '#models/plot-plant.js';
import { CarerUserIdsSchema } from '#models/plot-carer.js';
import { derivePersonDisplayName } from '#models/person.js';

export const PlotStageSchema = z.enum(PLOT_STAGES);
export const PermissionStatusSchema = z.enum(['unknown', 'needed', 'progress', 'confirmed', 'not_required', 'not_granted']);
const SunExposureSchema = z.enum(['Full sun', 'Partial sun', 'Shade', 'Unknown']);

export const PlotSchema = z.strictObject({
  id: z.uuid(),
  displayId: DisplayIdSchema,
  createdTime: z.string(),
  Latitude: z.number().optional().nullable(),
  Longitude: z.number().optional().nullable(),
  stage: PlotStageSchema.optional().nullable(),
  permissionStatus: PermissionStatusSchema.nullable(),
  locationConfirmed: z.boolean(),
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
  permissionAdditionalNote: z.string().nullable(),
  gardenCareNote: z.string().nullable(),
  sunExposure: SunExposureSchema.nullable(),
  environmentalNotes: z.string().nullable(),
  firstPlanted: z.iso.date().nullable(),
  activeSince: z.iso.datetime().nullable(),
  latestVisitDate: z.iso.date().nullable(),
  Alert: z.string().optional(),
  'Next Visit': z.string().optional(),
  assignedVolunteers: z.array(z.strictObject({ id: z.uuid(), displayName: z.string() })),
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
  submissionId: z.uuid().optional(),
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

const transitionText = z.string().trim().max(2000);
const transitionKeys = new Set(['stage', 'expectedStage', 'pauseReason', 'note']);

export const PlotUpdateSchema = PlotFieldsSchema.extend({
  expectedStage: PlotStageSchema.optional(),
  pauseReason: transitionText.optional(),
  note: transitionText.optional(),
  expectedValues: z.partialRecord(z.enum(plotEditorFields), z.string().nullable()).optional(),
}).superRefine((body, ctx) => {
  const keys = Object.keys(body);
  const isTransition = keys.some((key) => transitionKeys.has(key));
  if (isTransition) {
    if (keys.some((key) => !transitionKeys.has(key))) {
      ctx.addIssue({ code: 'custom', path: ['stage'], message: 'Stage changes must be saved separately from garden details' });
    }
    if (body.stage === undefined) {
      ctx.addIssue({ code: 'custom', path: ['stage'], message: 'Target stage is required' });
    }
    if (body.expectedStage === undefined) {
      ctx.addIssue({ code: 'custom', path: ['expectedStage'], message: 'Expected stage is required' });
    }
    if (body.stage === 'paused') {
      if (!body.pauseReason) ctx.addIssue({ code: 'custom', path: ['pauseReason'], message: 'Enter a staff-only pause reason' });
      if (body.note !== undefined) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Pauses only accept a staff-only reason' });
    } else if (body.pauseReason !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['pauseReason'], message: 'A reason is only allowed when pausing' });
    }
    return;
  }
  const { expectedValues, ...changes } = body;
  const changedFields = Object.keys(changes);
  if (!changedFields.length) {
    ctx.addIssue({ code: 'custom', path: ['body'], message: 'At least one field is required' });
    return;
  }
  if (expectedValues !== undefined && (
    !changedFields.every((field) => Object.hasOwn(expectedValues, field)) ||
    Object.keys(expectedValues).length !== changedFields.length
  )) {
    ctx.addIssue({ code: 'custom', path: ['expectedValues'], message: 'Expected values must match the fields being updated' });
  }
});

export function allowsAnonymousPlotCreation (env = process.env) {
  return env.NODE_ENV === 'development' && env.ALLOW_ANONYMOUS_PLOT_SUBMISSION === 'true';
}

function hasConfirmedLocation (plot) {
  if (!Number.isFinite(plot.latitude) || !Number.isFinite(plot.longitude)) return false;
  if (Math.abs(plot.latitude) > 90 || Math.abs(plot.longitude) > 180) return false;
  const parsed = parseMapCoordinates(plot.mapCoordinates);
  if (parsed.latitude == null || parsed.longitude == null) return false;
  return Math.abs(parsed.latitude - plot.latitude) < 1e-5 &&
    Math.abs(parsed.longitude - plot.longitude) < 1e-5;
}

export function formatPlotSummary (plot) {
  if (!plot) return plot;
  const createdTime = plot.createdAt instanceof Date
    ? plot.createdAt.toISOString()
    : (plot.createdTime || plot.createdAt);
  return {
    id: plot.id,
    displayId: formatDisplayId(plot.displayNumber),
    createdTime,
    Latitude: plot.latitude ?? undefined,
    Longitude: plot.longitude ?? undefined,
    stage: plot.stage ?? null,
    permissionStatus: plot.permissionStatus ?? null,
    locationConfirmed: hasConfirmedLocation(plot),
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
    permissionAdditionalNote: plot.permissionAdditionalNote ?? null,
    gardenCareNote: plot.gardenCareNote ?? null,
    sunExposure: plot.sunExposure ?? null,
    environmentalNotes: plot.environmentalNotes ?? null,
    firstPlanted: plot.originalPlantDate ? new Date(plot.originalPlantDate).toISOString().slice(0, 10) : null,
    activeSince: plot.activeSince?.toISOString() ?? null,
    latestVisitDate: latestVisit ? latestVisit.toISOString().slice(0, 10) : null,
    Alert: plot.alert ?? undefined,
    'Next Visit': plot.nextVisit ?? undefined,
    assignedVolunteers: (plot.assignedVolunteers ?? []).map(({ person }) => ({
      id: person.id,
      displayName: derivePersonDisplayName(person.user) || derivePersonDisplayName(person) || 'Volunteer',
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
      include: { person: { select: { id: true, firstName: true, lastName: true, user: { select: { firstName: true, lastName: true } } } } },
    },
  };
}

function formatPlotPhotos (photos) {
  if (!Array.isArray(photos) || photos.length === 0) return undefined;
  const urls = photos.map((row) => assetUrl('plot_photos', row.id, 'file', row.file)).filter(Boolean);
  return urls.length ? urls : undefined;
}

/**
 * Sync a plot's ordered Photos filename list in Postgres and S3.
 */
export async function syncPlotPhotos (tx, plotId, filenames, assetOptions) {
  await syncPhotos({
    delegate: tx.plotPhoto,
    table: 'plot_photos',
    field: 'Photos',
    parentFk: 'plotId',
    parentId: plotId,
    filenames,
    assetOptions,
  });
}

export function reloadPlotDetails (tx, id) {
  return tx.plot.findUnique({
    where: { id },
    include: plotDetailInclude(),
  });
}

export function isUuid (value) {
  return typeof value === 'string' && z.regexes.guid.test(value);
}

export async function findPlotByPublicId (prisma, id, { select, include, allowSearchFormat = false } = {}) {
  if (typeof id !== 'string' || !id || id.includes('\0')) return null;
  const options = select ? { select } : { include: include === undefined ? plotDetailInclude() : include };
  if (isUuid(id)) {
    return prisma.plot.findUnique({ where: { id }, ...options });
  }
  const displayNumber = parseDisplayId(id, { allowSearchFormat });
  if (displayNumber !== null) {
    return prisma.plot.findUnique({ where: { displayNumber }, ...options });
  }
  return prisma.plot.findUnique({ where: { airtableId: id }, ...options });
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
    if (issue) throw new ValidationError(issue.path[0], issue.message);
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
