import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPagination } from '#lib/offset-pagination.js';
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
    const { skip, take, slice } = offsetPagination(request.query);
    const open = status === 'pending' || status === 'followup';

    const records = await fastify.prisma.visitorObservationReport.findMany({
      where: status === 'handled' ? { status: { in: ['done', 'dismissed'] } } : { status },
      select: visitorReportSelect,
      orderBy: open
        ? [{ createdAt: 'asc' }, { id: 'asc' }]
        : [{ handledAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
    });

    return reply.code(StatusCodes.OK).send(slice(records, reply).map(formatAdminVisitorReport));
  });
}
