import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';

export default async function (fastify) {
  fastify.get('/carers', {
    onRequest: fastify.requireAdmin,
    schema: {
      description: 'Search active registered users available for staff carer assignment. Use X-Next-Offset for the next page.',
      querystring: z.strictObject({
        search: z.string().trim().min(1).max(200).optional(),
        ...offsetPaginationFields({ defaultPageSize: 10 }),
      }),
      response: {
        [StatusCodes.OK]: z.array(z.strictObject({ id: z.string().uuid(), displayName: z.string(), email: z.string() })),
        [StatusCodes.UNAUTHORIZED]: { description: 'Unauthorized' },
        [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const { search } = request.query;
    const { skip, take, slice } = offsetPagination(request.query);
    const records = await fastify.prisma.user.findMany({
      where: {
        banned: false,
        emailVerified: true,
        ...(search && {
          AND: search.split(/\s+/).map((term) => ({
            OR: ['firstName', 'lastName', 'email'].map((field) => ({ [field]: { contains: term, mode: 'insensitive' } })),
          })),
        }),
      },
      select: { id: true, firstName: true, lastName: true, email: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      skip,
      take,
    });
    return slice(records, reply).map(({ id, firstName, lastName, email }) => ({ id, displayName: `${firstName} ${lastName}`, email }));
  });
}
