import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { PersonResponseSchema } from '#models/person.js';

export default async function (fastify, opts) {
  fastify.get(
    '/',
    {
      schema: {
        description: 'Returns a paginated list of People.',
        querystring: z.object({
          page: z.coerce.number().optional(),
          perPage: z.coerce.number().optional(),
          search: z.string().optional(),
        }),
        response: {
          [StatusCodes.OK]: z.array(PersonResponseSchema),
          [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
        },
      },
      onRequest: fastify.requireAdmin,
    },
    async function (request, reply) {
      const { page = '1', perPage = '25', search } = request.query;

      const options = {
        page,
        perPage,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { email: 'asc' }, { id: 'asc' }],
        include: {
          invites: {
            where: { acceptedAt: null, revokedAt: null },
            select: { id: true },
            take: 1,
          },
        },
      };

      const trimmedSearch = search?.trim();
      if (trimmedSearch) {
        options.where = {
          AND: trimmedSearch.split(/\s+/).map((term) => ({
            OR: [
              { firstName: { contains: term, mode: 'insensitive' } },
              { lastName: { contains: term, mode: 'insensitive' } },
              { email: { contains: term, mode: 'insensitive' } },
              { phone: { contains: term } },
            ],
          })),
        };
      }

      const { records, total } = await fastify.prisma.person.paginate(options);
      return reply
        .setPaginationHeaders(page, perPage, total)
        .send(records.map((data) => ({
          id: data.id,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          phone: data.phone,
          hasAccount: Boolean(data.userId),
          hasPendingInvite: !data.userId && data.invites.length > 0,
        })));
    }
  );
}
