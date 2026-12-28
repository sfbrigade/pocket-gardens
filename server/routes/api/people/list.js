import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPaginationFields, setPaginationHeaders } from '#lib/offset-pagination.js';
import { PersonResponseSchema } from '#models/person.js';

export default async function (fastify, opts) {
  fastify.get(
    '/',
    {
      schema: {
        description: 'Returns a page of People. X-Total-Count gives the number of matching people. X-Next-Offset is present when another page is available.',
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
      onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    },
    async function (request, reply) {
      const trimmedSearch = request.query.search?.trim();

      const where = trimmedSearch
        ? {
            AND: trimmedSearch.split(/\s+/).map((term) => ({
              OR: [
                { firstName: { contains: term, mode: 'insensitive' } },
                { lastName: { contains: term, mode: 'insensitive' } },
                { email: { contains: term, mode: 'insensitive' } },
                { phone: { contains: term } },
              ],
            })),
          }
        : undefined;
      const page = await fastify.prisma.person.paginate({
        pagination: request.query,
        includeTotal: true,
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { email: 'asc' }, { id: 'asc' }],
      });
      setPaginationHeaders(reply, page);

      return reply.code(StatusCodes.OK).send(
        page.records.map((data) => ({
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
