import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { canViewSensitiveMaintenance, privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';
import { canViewPlot } from '#lib/plot-lifecycle.js';
import { findPlotByPublicId, PlotStageSchema } from '#models/plot.js';
import { formatMaintenanceRecord, maintenanceRecordSelect, MaintenanceRecordSchema } from '#models/maintenance-record.js';

const HistoryEntry = z.discriminatedUnion('kind', [
  MaintenanceRecordSchema.extend({ kind: z.literal('visit') }),
  z.strictObject({
    kind: z.literal('stageChange'),
    id: z.uuid(),
    fromStage: PlotStageSchema,
    toStage: PlotStageSchema,
    date: z.iso.date(),
    createdAt: z.iso.datetime(),
    note: z.string().nullable(),
    credit: z.literal('Pocket Gardens team'),
    authorRole: z.literal('staff'),
    staffPauseReason: z.string().nullable().optional(),
  }),
]);

async function loadHistory (tx, publicId, viewer, { skip, take }) {
  const plot = await findPlotByPublicId(tx, publicId, { select: { id: true, stage: true } });
  if (!canViewPlot(viewer, plot)) return null;
  const rows = await tx.$queryRaw`
    SELECT 'visit' AS kind, id, date, "createdAt"
      FROM "MaintenanceRecord" WHERE "plotId" = ${plot.id}::uuid AND "deletedAt" IS NULL
    UNION ALL
    SELECT 'stageChange', id, date, "createdAt"
      FROM "PlotStageChange" WHERE "plotId" = ${plot.id}::uuid
    ORDER BY date DESC NULLS LAST, "createdAt" DESC, kind, id
    LIMIT ${take} OFFSET ${skip}`;
  const visitIds = rows.filter(row => row.kind === 'visit').map(row => row.id);
  const changeIds = rows.filter(row => row.kind === 'stageChange').map(row => row.id);
  const visits = visitIds.length
    ? await tx.maintenanceRecord.findMany({
      where: { id: { in: visitIds } },
      select: maintenanceRecordSelect(viewer),
    })
    : [];
  const changes = changeIds.length
    ? await tx.plotStageChange.findMany({
      where: { id: { in: changeIds } },
      select: {
        id: true,
        fromStage: true,
        toStage: true,
        date: true,
        createdAt: true,
        note: true,
        staffPauseReason: canViewSensitiveMaintenance(viewer),
      },
    })
    : [];
  const byVisit = new Map(visits.map(visit => [visit.id, formatMaintenanceRecord(visit, viewer)]));
  const byChange = new Map(changes.map(change => [change.id, {
    ...change,
    date: change.date.toISOString().slice(0, 10),
    createdAt: change.createdAt.toISOString(),
    credit: 'Pocket Gardens team',
    authorRole: 'staff',
  }]));
  return rows.map(({ kind, id }) => ({ kind, ...(kind === 'visit' ? byVisit : byChange).get(id) }));
}

export default async function (fastify) {
  fastify.get('/:id/history', {
    onRequest: privateMaintenanceResponse,
    schema: {
      description: 'Returns visits and immutable stage changes ordered by San Francisco calendar date (newest first, undated last), creation time, kind, and ID. Use X-Next-Offset for the next page. Only active administrators receive staffPauseReason; archived gardens require an active signed-in account.',
      params: z.object({ id: z.string().min(1) }),
      querystring: z.strictObject(offsetPaginationFields({ defaultPageSize: 20 })),
      response: {
        [StatusCodes.OK]: z.array(HistoryEntry),
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const page = offsetPagination(request.query);
    // The page order and its redacted contents must come from the same snapshot.
    const entries = await fastify.prisma.$transaction(
      tx => loadHistory(tx, request.params.id, request.user, page),
      { isolationLevel: 'RepeatableRead' }
    );
    if (!entries) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.OK).send(page.slice(entries, reply));
  });
}
