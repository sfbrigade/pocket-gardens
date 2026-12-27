import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';
import { UserResponseSchema, formatUser } from '#models/user.js';

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a paginated list of Users. Use X-Next-Offset for the next page.',
      querystring: z.object(offsetPaginationFields({ defaultPageSize: 25 })),
      response: {
        [StatusCodes.OK]: z.array(UserResponseSchema),
        ...fastify.authResponses,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      }
    },
    onRequest: fastify.requireAdmin
  },
  async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const { skip, take, slice } = offsetPagination(request.query);
    const records = await fastify.prisma.user.findMany({
      orderBy: [
        { lastName: 'asc' },
        { firstName: 'asc' },
        { email: 'asc' },
        { id: 'asc' },
      ],
      skip,
      take,
    });
    return reply.code(StatusCodes.OK).send(slice(records, reply).map(formatUser));
  });
}
