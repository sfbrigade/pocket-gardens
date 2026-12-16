import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { InviteResponseSchema } from '#models/invite.js';

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a paginated list of Invites.',
      querystring: z.object({
        page: z.coerce.number().optional(),
        perPage: z.coerce.number().optional(),
      }),
      response: {
        [StatusCodes.OK]: z.array(InviteResponseSchema),
        [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
      }
    },
    onRequest: fastify.requireAdmin
  },
  async function (request, reply) {
    const { page = '1', perPage = '25' } = request.query;
    const options = {
      page,
      perPage,
      where: {
        acceptedAt: null,
        revokedAt: null,
        OR: [
          { personId: null },
          { person: { userId: null } },
        ],
      },
      orderBy: [
        { createdAt: 'desc' },
        { lastName: 'asc' },
        { firstName: 'asc' },
        { email: 'asc' }
      ]
    };
    const { records, total } = await fastify.prisma.invite.paginate(options);
    return reply.setPaginationHeaders(page, perPage, total).send(records);
  });
}
