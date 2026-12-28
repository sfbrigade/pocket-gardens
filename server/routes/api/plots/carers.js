import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPaginationFields, setPaginationHeaders } from '#lib/offset-pagination.js';

export default async function (fastify) {
  fastify.get('/carers', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Search active registered users available for staff carer assignment. Use X-Next-Offset for the next page.',
      querystring: z.strictObject({
        search: z.string().trim().min(1).max(200).optional(),
        ...offsetPaginationFields({ defaultPageSize: 10 }),
      }),
      response: {
        [StatusCodes.OK]: z.array(z.strictObject({ id: z.uuid(), displayName: z.string(), email: z.string() })),
        ...fastify.authResponses,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const { search } = request.query;
    const page = await fastify.prisma.user.paginate({
      pagination: request.query,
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
    });
    setPaginationHeaders(reply, page);
    return reply.code(StatusCodes.OK).send(page.records.map(({ id, firstName, lastName, email }) => ({
      id, displayName: `${firstName} ${lastName}`, email,
    })));
  });
}
