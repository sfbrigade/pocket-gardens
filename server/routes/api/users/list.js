import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPaginationFields, paginate } from '#lib/offset-pagination.js';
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
    const records = await paginate(fastify.prisma.user, {
      pagination: request.query,
      includeTotal: true,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { email: 'asc' }, { id: 'asc' }],
    }, reply);
    return reply.code(StatusCodes.OK).send(records.map(formatUser));
  });
}
