import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPaginationFields, setPaginationHeaders } from '#lib/offset-pagination.js';
import { UserResponseSchema, formatUser } from '#models/user.js';

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a page of Users. X-Total-Count gives the total number of users. X-Next-Offset is present when another page is available.',
      querystring: z.object(offsetPaginationFields({ defaultPageSize: 25 })),
      response: {
        [StatusCodes.OK]: z.array(UserResponseSchema),
        ...fastify.authResponses,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      }
    },
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin]
  },
  async function (request, reply) {
    const page = await fastify.prisma.user.paginate({
      pagination: request.query,
      includeTotal: true,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { email: 'asc' }, { id: 'asc' }],
    });
    setPaginationHeaders(reply, page);
    return reply.code(StatusCodes.OK).send(page.records.map(formatUser));
  });
}
