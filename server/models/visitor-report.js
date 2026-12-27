import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { canViewPlot } from '#lib/plot-lifecycle.js';
import { OBSERVATION_ELIGIBLE_STAGES, hasSensitiveObservation, today } from '#lib/maintenance-policy.js';
import { ObservationsSchema } from '#lib/observations.js';
import { offsetPaginationFields } from '#lib/offset-pagination.js';
import { DisplayIdSchema, formatDisplayId } from '#lib/plot-display-id.js';
import { ValidationError } from '#lib/validation-error.js';
import { derivePersonDisplayName } from '#models/person.js';

export const MAX_VISITOR_REPORT_NOTES = 2000;
export const MAX_VISITOR_REPORT_CONTACT = 200;
const ReportStatus = z.enum(['pending', 'followup', 'done', 'dismissed']);
const ReportListStatus = z.enum(['pending', 'followup', 'handled']);
const ReportUpdateStatus = z.enum(['followup', 'done', 'dismissed']);

const DateSchema = z.iso.date({ error: 'Invalid date' });
const safeText = (max, message) => z.string().trim().max(max)
  .refine(value => !value.includes('\0') && value.isWellFormed(), message)
  .nullish();

export const VisitorReportCreateSchema = z.strictObject({
  submissionId: z.uuid(),
  plotId: z.union([z.uuid(), DisplayIdSchema]),
  plotUncertain: z.boolean().default(false),
  plantId: z.uuid().nullable().optional(),
  observedDate: DateSchema
    .refine(value => value >= '0001-01-01', 'Invalid date')
    .refine(value => value <= today(), 'Choose a date no later than today'),
  observations: ObservationsSchema.default([]),
  notes: safeText(MAX_VISITOR_REPORT_NOTES, 'Remove invalid characters from your note.'),
  reporterContact: safeText(MAX_VISITOR_REPORT_CONTACT, 'Remove invalid characters from your contact info.'),
}).superRefine((body, ctx) => {
  if (!body.observations.length && !body.notes) {
    ctx.addIssue({ code: 'custom', path: ['notes'], message: 'Select an observation or add a note' });
  }
  if (body.plotUncertain && body.plantId) {
    ctx.addIssue({ code: 'custom', path: ['plantId'], message: 'Specific plant cannot be set when the garden is uncertain' });
  }
});

export const VisitorReportReceiptSchema = z.strictObject({
  received: z.literal(true),
});

export const AdminVisitorReportSchema = z.strictObject({
  id: z.uuid(),
  status: ReportStatus,
  observedDate: DateSchema,
  observations: z.array(z.string()),
  isSensitive: z.boolean(),
  notes: z.string().nullable(),
  reporterContact: z.string().nullable(),
  plotId: z.uuid(),
  plotUncertain: z.boolean(),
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
  status: ReportListStatus.default('pending'),
});

export const AdminVisitorReportUpdateSchema = z.strictObject({
  status: ReportUpdateStatus,
});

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
  plotUncertain: true,
  plantId: true,
  observedDate: true,
  observations: true,
  notes: true,
  reporterContact: true,
  status: true,
  createdAt: true,
  handledAt: true,
  plot: {
    select: {
      displayNumber: true,
      name: true,
      streetAddress: true,
      streetCityAddress: true,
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

export function formatAdminVisitorReport (row) {
  const plant = row.plant;
  return {
    id: row.id,
    status: row.status,
    observedDate: row.observedDate.toISOString().slice(0, 10),
    observations: row.observations,
    isSensitive: hasSensitiveObservation(row.observations),
    notes: row.notes,
    reporterContact: row.reporterContact,
    plotId: row.plotId,
    plotUncertain: row.plotUncertain,
    plotDisplayId: formatDisplayId(row.plot.displayNumber),
    plotName: row.plot.name,
    plotStreetAddress: row.plot.streetCityAddress?.trim() || row.plot.streetAddress?.trim() || null,
    plotStage: row.plot.stage,
    plantId: row.plantId,
    plantName: plant?.plantName?.trim() || plant?.commonName?.trim() || plant?.latinName?.trim() || null,
    createdAt: row.createdAt.toISOString(),
    handledAt: row.handledAt?.toISOString() ?? null,
    handledBy: row.handledBy
      ? {
          id: row.handledBy.id,
          displayName: derivePersonDisplayName(row.handledBy, 'Staff'),
        }
      : null,
  };
}

export async function replayVisitorReportCreate (prisma, { body, user }, reply, fingerprint) {
  const row = await prisma.visitorObservationReport.findUnique({
    where: { submissionId: body.submissionId },
    select: {
      submissionFingerprint: true,
      plot: { select: { stage: true } },
    },
  });
  if (!row) return false;
  if (!canViewPlot(user, row.plot)) {
    reply.code(StatusCodes.NOT_FOUND).send();
  } else if (row.submissionFingerprint !== fingerprint) {
    reply.code(StatusCodes.CONFLICT).send({
      message: 'This draft was already sent with different details. Start a new report if you noticed something else.',
    });
  } else {
    reply.code(StatusCodes.OK).send({ received: true });
  }
  return true;
}
