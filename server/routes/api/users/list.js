import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';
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
    const { skip, take, slice } = offsetPagination(request.query);
    const [records, total] = await Promise.all([
      fastify.prisma.user.findMany({
        orderBy: [
          { lastName: 'asc' },
          { firstName: 'asc' },
          { email: 'asc' },
          { id: 'asc' },
        ],
        skip,
        take,
      }),
      fastify.prisma.user.count(),
    ]);
    reply.header('X-Total-Count', String(total));
    return reply.code(StatusCodes.OK).send(slice(records, reply).map(formatUser));
  });
}
