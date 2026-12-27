import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import {
  AdminVisitorReportSchema,
  AdminVisitorReportUpdateSchema,
  formatAdminVisitorReport,
  visitorReportSelect,
} from '#models/visitor-report.js';

export default async function (fastify) {
  fastify.patch('/:id', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Updates a visitor observation report review status (followup, done, or dismissed) without overwriting resolved attribution.',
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
    const { status } = request.body;
    const allowedFrom = status === 'followup' ? ['pending'] : ['pending', 'followup'];

    await fastify.prisma.visitorObservationReport.updateMany({
      where: { id, status: { in: allowedFrom } },
      data: {
        status,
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
