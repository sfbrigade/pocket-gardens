import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import Invite from '#models/invite.js';

export default async function (fastify, opts) {
  fastify.delete('/:id',
    {
      schema: {
        description: 'Revokes an Invite by id',
        params: z.object({
          id: z.string().uuid()
        }),
        response: {
          [StatusCodes.OK]: Invite.ResponseSchema,
          [StatusCodes.GONE]: z.null(),
          [StatusCodes.NOT_FOUND]: z.null(),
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
