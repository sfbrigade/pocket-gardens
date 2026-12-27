import rateLimit from '@fastify/rate-limit';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { jsonFingerprint } from '#lib/json-fingerprint.js';
import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { canViewPlot } from '#lib/plot-lifecycle.js';
import { ValidationError } from '#lib/validation-error.js';
import { findPlotByPublicId } from '#models/plot.js';
import {
  replayVisitorReportCreate,
  validateVisitorReportStage,
  VisitorReportCreateSchema,
  VisitorReportReceiptSchema,
} from '#models/visitor-report.js';

export default async function (fastify) {
  fastify.addHook('onRequest', privateMaintenanceResponse);
  const configured = Number(process.env.VISITOR_REPORT_RATE_LIMIT_MAX);
  await fastify.register(rateLimit, {
    global: false,
    max: Number.isSafeInteger(configured) && configured > 0 ? configured : 10,
    timeWindow: '15 minutes',
    cache: 10000,
    errorResponseBuilder (_request, context) {
      const error = new Error('Too many reports sent recently. Please try again in a few minutes.');
      error.statusCode = context.statusCode;
      return error;
    },
  });

  fastify.post('/', {
    bodyLimit: 16 * 1024,
    config: { rateLimit: {} },
    schema: {
      description: 'Submits a private visitor observation report for staff review, safely replaying identical retries.',
      body: VisitorReportCreateSchema,
      response: {
        [StatusCodes.OK]: VisitorReportReceiptSchema,
        [StatusCodes.CREATED]: VisitorReportReceiptSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
        [StatusCodes.REQUEST_TOO_LONG]: z.object({ statusCode: z.number(), message: z.string() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
        [StatusCodes.TOO_MANY_REQUESTS]: z.object({
          statusCode: z.number(),
          message: z.string(),
        }),
      },
    },
  }, async (request, reply) => {
    const fingerprint = jsonFingerprint(request.body);
    if (await replayVisitorReportCreate(fastify.prisma, request, reply, fingerprint)) return reply;

    const { plotId, plotUncertain, plantId, observedDate, observations, notes, reporterContact, submissionId } = request.body;

    try {
      const outcome = await fastify.prisma.$transaction(async (tx) => {
        const plot = await findPlotByPublicId(tx, plotId, { select: { id: true } });
        if (!plot) return StatusCodes.NOT_FOUND;

        const [currentPlot] = await tx.$queryRaw`SELECT "stage" FROM "Plot" WHERE id = ${plot.id}::uuid FOR SHARE`;
        if (!canViewPlot(request.user, currentPlot)) return StatusCodes.NOT_FOUND;
        validateVisitorReportStage(currentPlot);

        if (plantId) {
          const plotPlant = await tx.plotPlant.findUnique({
            where: { plotId_plantId: { plotId: plot.id, plantId } },
            select: { id: true },
          });
          if (!plotPlant) throw new ValidationError('plantId', 'Plant is not recorded at this garden');
        }

        await tx.visitorObservationReport.create({
          data: {
            plotId: plot.id,
            plotUncertain,
            plantId: plantId ?? null,
            submissionId,
            submissionFingerprint: fingerprint,
            observedDate: new Date(`${observedDate}T00:00:00.000Z`),
            observations,
            notes: notes || null,
            reporterContact: reporterContact || null,
          },
        });
        return StatusCodes.CREATED;
      });

      if (outcome === StatusCodes.NOT_FOUND) return reply.code(StatusCodes.NOT_FOUND).send();
      return reply.code(StatusCodes.CREATED).send({ received: true });
    } catch (error) {
      if (error.code === 'P2002' && await replayVisitorReportCreate(fastify.prisma, request, reply, fingerprint)) return reply;
      throw error;
    }
  });
}
