import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateVisitorReportResponse } from '#lib/visitor-report-policy.js';
import {
  AdminVisitorReportSchema,
  AdminVisitorReportUpdateSchema,
  formatAdminVisitorReport,
  visitorReportSelect,
} from '#models/visitor-report.js';

export default async function (fastify) {
  fastify.patch('/:id', {
    onRequest: [privateVisitorReportResponse, fastify.requireAdmin],
    schema: {
      description: 'Marks a visitor observation report as handled without overwriting prior handler attribution.',
      params: z.object({ id: z.uuid() }),
      body: AdminVisitorReportUpdateSchema,
      response: {
        ...fastify.authResponses,
        [StatusCodes.OK]: AdminVisitorReportSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;

    await fastify.prisma.visitorObservationReport.updateMany({
      where: { id, handledAt: null },
      data: {
        handledAt: new Date(),
        handledById: request.user.id,
      },
    });

    const record = await fastify.prisma.visitorObservationReport.findUnique({
      where: { id },
      select: visitorReportSelect,
    });
    if (!record) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.OK).send(formatAdminVisitorReport(record));
  });
}
