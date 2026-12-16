import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { InviteResponseSchema } from '#models/invite.js';

export default async function (fastify, opts) {
  fastify.delete('/:id',
    {
      schema: {
        description: 'Revokes an Invite by id',
        params: z.object({
          id: z.uuid()
        }),
        response: {
          ...fastify.authResponses,
          [StatusCodes.OK]: InviteResponseSchema,
          [StatusCodes.GONE]: { description: 'Gone' },
          [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        },
      },
      onRequest: fastify.requireAdmin
    },
    async function (request, reply) {
      const { id } = request.params;
      const [revoked] = await fastify.prisma.invite.updateManyAndReturn({
        where: { id, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: request.user.id },
      });
      if (revoked) return reply.send(revoked);

      const invite = await fastify.prisma.invite.findUnique({ where: { id }, select: { id: true } });
      return reply.code(invite ? StatusCodes.GONE : StatusCodes.NOT_FOUND).send();
    });
}
