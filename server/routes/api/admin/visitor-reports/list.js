import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { offsetPagination } from '#lib/offset-pagination.js';
import { privateVisitorReportResponse } from '#lib/visitor-report-policy.js';
import {
  AdminVisitorReportListQuerySchema,
  AdminVisitorReportSchema,
  formatAdminVisitorReport,
  visitorReportSelect,
} from '#models/visitor-report.js';

export default async function (fastify) {
  fastify.get('/', {
    onRequest: [privateVisitorReportResponse, fastify.requireAdmin],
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
    const pending = status === 'pending';

    const records = await fastify.prisma.visitorObservationReport.findMany({
      where: pending ? { handledAt: null } : { handledAt: { not: null } },
      select: visitorReportSelect,
      orderBy: pending
        ? [{ createdAt: 'asc' }, { id: 'asc' }]
        : [{ handledAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
    });

    return reply.code(StatusCodes.OK).send(slice(records, reply).map(formatAdminVisitorReport));
  });
}
