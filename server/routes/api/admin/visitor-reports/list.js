import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { setPaginationHeaders } from '#lib/offset-pagination.js';
import {
  AdminVisitorReportListQuerySchema,
  AdminVisitorReportSchema,
  formatAdminVisitorReport,
  visitorReportSelect,
} from '#models/visitor-report.js';

export default async function (fastify) {
  fastify.get('/', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Returns a paginated staff list of visitor observation reports. Use X-Next-Offset for the next page.',
      querystring: AdminVisitorReportListQuerySchema,
      response: {
        ...fastify.authResponses,
        [StatusCodes.OK]: z.array(AdminVisitorReportSchema),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const { status } = request.query;
    const page = await fastify.prisma.visitorObservationReport.paginate({
      pagination: request.query,
      where: status === 'handled' ? { status: { in: ['done', 'dismissed'] } } : { status },
      select: visitorReportSelect,
      orderBy: status === 'handled'
        ? [{ handledAt: 'desc' }, { id: 'asc' }]
        : [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    setPaginationHeaders(reply, page);

    return reply.code(StatusCodes.OK).send(page.records.map(formatAdminVisitorReport));
  });
}
