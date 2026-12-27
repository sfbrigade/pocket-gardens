import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';
import { PersonResponseSchema } from '#models/person.js';

export default async function (fastify, opts) {
  fastify.get(
    '/',
    {
      schema: {
        description: 'Returns a paginated list of People. Use X-Next-Offset for the next page.',
        querystring: z.object({
          ...offsetPaginationFields({ defaultPageSize: 25 }),
          search: z.string().optional(),
        }),
        response: {
          [StatusCodes.OK]: z.array(PersonResponseSchema),
          ...fastify.authResponses,
          [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
        },
      },
      onRequest: fastify.requireAdmin,
    },
    async function (request, reply) {
      reply.header('Cache-Control', 'private, no-store');
      const { skip, take, slice } = offsetPagination(request.query);
      const trimmedSearch = request.query.search?.trim();

      const records = await fastify.prisma.person.findMany({
        ...(trimmedSearch && {
          where: {
            AND: trimmedSearch.split(/\s+/).map((term) => ({
              OR: [
                { firstName: { contains: term, mode: 'insensitive' } },
                { lastName: { contains: term, mode: 'insensitive' } },
                { email: { contains: term, mode: 'insensitive' } },
                { phone: { contains: term } },
              ],
            })),
          },
        }),
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { email: 'asc' }, { id: 'asc' }],
        skip,
        take,
      });

      return reply.code(StatusCodes.OK).send(
        slice(records, reply).map((data) => ({
          id: data.id,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          phone: data.phone,
          hasAccount: Boolean(data.userId),
        }))
      );
    }
  );
}
