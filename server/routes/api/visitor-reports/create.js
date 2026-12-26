import rateLimit from '@fastify/rate-limit';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { ValidationError } from '#lib/validation-error.js';
import { canAccessVisitorReportPlot, validateVisitorReportStage } from '#lib/visitor-report-policy.js';
import { findPlotByPublicId } from '#models/plot.js';
import {
  replayVisitorReportCreate,
  VISITOR_REPORT_BODY_LIMIT,
  VisitorReportCreateSchema,
  visitorReportFingerprint,
  VisitorReportReceiptSchema,
} from '#models/visitor-report.js';

const DEFAULT_RATE_LIMIT_MAX = 10;

function visitorReportRateLimitMax () {
  const configured = Number(process.env.VISITOR_REPORT_RATE_LIMIT_MAX);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_RATE_LIMIT_MAX;
}

export default async function (fastify) {
  fastify.addHook('onSend', async (_request, reply, payload) => {
    reply.header('Cache-Control', 'private, no-store');
    return payload;
  });

  await fastify.register(rateLimit, {
    global: false,
    hook: 'onRequest',
    max: visitorReportRateLimitMax,
    timeWindow: '15 minutes',
    cache: 10000,
    keyGenerator: (request) => request.ip,
    errorResponseBuilder (_request, context) {
      return {
        statusCode: StatusCodes.TOO_MANY_REQUESTS,
        message: 'Too many reports sent recently. Please try again in a few minutes.',
        retryAfter: Math.ceil(context.ttl / 1000),
      };
    },
  });

  fastify.post('/', {
    bodyLimit: VISITOR_REPORT_BODY_LIMIT,
    config: { rateLimit: {} },
    schema: {
      description: 'Submits a private visitor observation report for staff review, safely replaying identical retries.',
      body: VisitorReportCreateSchema,
      response: {
        [StatusCodes.OK]: VisitorReportReceiptSchema,
        [StatusCodes.CREATED]: VisitorReportReceiptSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
        [StatusCodes.PAYLOAD_TOO_LARGE]: z.object({ statusCode: z.number(), message: z.string() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
        [StatusCodes.TOO_MANY_REQUESTS]: z.object({
          statusCode: z.number(),
          message: z.string(),
          retryAfter: z.number().optional(),
        }),
      },
    },
  }, async (request, reply) => {
    if (await replayVisitorReportCreate(fastify.prisma, request, reply)) return reply;

    const { plotId, plantId, observedDate, observations, notes, submissionId } = request.body;
    const fingerprint = visitorReportFingerprint(request.body);

    try {
      const outcome = await fastify.prisma.$transaction(async (tx) => {
        const plot = await findPlotByPublicId(tx, plotId, { select: { id: true, stage: true } });
        if (!canAccessVisitorReportPlot(request.user, plot)) return StatusCodes.NOT_FOUND;

        const [currentPlot] = await tx.$queryRaw`SELECT "stage" FROM "Plot" WHERE id = ${plot.id}::uuid FOR SHARE`;
        if (!canAccessVisitorReportPlot(request.user, currentPlot)) return StatusCodes.NOT_FOUND;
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
            plantId: plantId ?? null,
            submissionId,
            submissionFingerprint: fingerprint,
            observedDate: new Date(`${observedDate}T00:00:00.000Z`),
            observations,
            notes: notes || null,
          },
        });
        return StatusCodes.CREATED;
      });

      if (outcome === StatusCodes.NOT_FOUND) return reply.code(StatusCodes.NOT_FOUND).send();
      return reply.code(StatusCodes.CREATED).send({ received: true });
    } catch (error) {
      if (!(error instanceof ValidationError) && await replayVisitorReportCreate(fastify.prisma, request, reply)) return reply;
      throw error;
    }
  });
}
