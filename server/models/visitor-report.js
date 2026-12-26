import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { jsonFingerprint } from '#lib/json-fingerprint.js';
import { OBSERVATION_ELIGIBLE_STAGES, hasSensitiveObservation, today } from '#lib/maintenance-policy.js';
import { ObservationsSchema } from '#lib/observations.js';
import { offsetPaginationFields } from '#lib/offset-pagination.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { ValidationError } from '#lib/validation-error.js';
import { derivePersonDisplayName } from '#models/person.js';

export const MAX_VISITOR_REPORT_NOTES = 2000;
export const VISITOR_REPORT_BODY_LIMIT = 16 * 1024;
export const VISITOR_REPORT_STATUSES = ['pending', 'handled'];

const DateSchema = z.iso.date({ error: 'Invalid date' });
const PublicPlotIdSchema = z.union([z.uuid(), DisplayIdSchema]);

export function hasVisitorReportContent (body) {
  return Boolean(body.observations?.length || body.notes?.trim());
}

export const VisitorReportCreateSchema = z.strictObject({
  submissionId: z.uuid(),
  plotId: PublicPlotIdSchema,
  plantId: z.uuid().nullable().optional(),
  observedDate: DateSchema.refine(value => value <= today(), 'Choose a date no later than today'),
  observations: ObservationsSchema.default([]),
  notes: z.string().trim().max(MAX_VISITOR_REPORT_NOTES).nullable().optional(),
}).refine(hasVisitorReportContent, {
  path: ['notes'],
  message: 'Select an observation or add a note',
});

export const VisitorReportReceiptSchema = z.strictObject({
  received: z.literal(true),
});

export const AdminVisitorReportSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(VISITOR_REPORT_STATUSES),
  observedDate: DateSchema,
  observations: z.array(z.string()),
  isSensitive: z.boolean(),
  notes: z.string().nullable(),
  plotId: z.uuid(),
  plotDisplayId: DisplayIdSchema,
  plotName: z.string().nullable(),
  plotStreetAddress: z.string().nullable(),
  plotStage: z.string().nullable(),
  plantId: z.uuid().nullable(),
  plantName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  handledAt: z.iso.datetime().nullable(),
  handledBy: z.strictObject({
    id: z.uuid(),
    displayName: z.string(),
  }).nullable(),
});

export const AdminVisitorReportListQuerySchema = z.strictObject({
  ...offsetPaginationFields({ defaultPageSize: 25 }),
  status: z.enum(VISITOR_REPORT_STATUSES).default('pending'),
});

export const AdminVisitorReportUpdateSchema = z.strictObject({
  status: z.literal('handled'),
});

export const visitorReportFingerprint = jsonFingerprint;

export function validateVisitorReportStage (plot) {
  if (plot?.stage === 'archived') {
    throw new ValidationError('plotId', 'Archived gardens are read-only and are not accepting new observations.');
  }
  if (!OBSERVATION_ELIGIBLE_STAGES.includes(plot?.stage)) {
    throw new ValidationError('plotId', 'This garden is not accepting new observations.');
  }
}

export const visitorReportSelect = {
  id: true,
  plotId: true,
  plantId: true,
  observedDate: true,
  observations: true,
  notes: true,
  createdAt: true,
  handledAt: true,
  plot: {
    select: {
      displayNumber: true,
      name: true,
      streetAddress: true,
      stage: true,
    },
  },
  plant: {
    select: {
      plantName: true,
      commonName: true,
      latinName: true,
    },
  },
  handledBy: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
    },
  },
};

function formatDate (date) {
  return date instanceof Date ? date.toISOString().slice(0, 10) : date;
}

function formatTimestamp (date) {
  return date instanceof Date ? date.toISOString() : date;
}

export function formatAdminVisitorReport (row) {
  if (!row) return row;
  const plant = row.plant;
  return {
    id: row.id,
    status: row.handledAt ? 'handled' : 'pending',
    observedDate: formatDate(row.observedDate),
    observations: row.observations,
    isSensitive: hasSensitiveObservation(row.observations),
    notes: row.notes ?? null,
    plotId: row.plotId,
    plotDisplayId: formatDisplayId(row.plot.displayNumber),
    plotName: row.plot?.name ?? null,
    plotStreetAddress: row.plot?.streetAddress ?? null,
    plotStage: row.plot?.stage ?? null,
    plantId: row.plantId ?? null,
    plantName: plant ? (plant.plantName || plant.commonName || plant.latinName || null) : null,
    createdAt: formatTimestamp(row.createdAt),
    handledAt: row.handledAt ? formatTimestamp(row.handledAt) : null,
    handledBy: row.handledBy
      ? {
          id: row.handledBy.id,
          displayName: derivePersonDisplayName(row.handledBy, 'Staff'),
        }
      : null,
  };
}

export async function replayVisitorReportCreate (prisma, { body, user }, reply) {
  const row = await prisma.visitorObservationReport.findUnique({
    where: { submissionId: body.submissionId },
    select: {
      submissionFingerprint: true,
      plot: { select: { stage: true } },
    },
  });
  if (!row) return false;
  if (!user?.isActive && row.plot?.stage === 'archived') {
    reply.code(StatusCodes.NOT_FOUND).send();
  } else if (row.submissionFingerprint !== visitorReportFingerprint(body)) {
    reply.code(StatusCodes.CONFLICT).send({
      message: 'This draft was already sent with different details. Start a new report if you noticed something else.',
    });
  } else {
    reply.code(StatusCodes.OK).send({ received: true });
  }
  return true;
}
