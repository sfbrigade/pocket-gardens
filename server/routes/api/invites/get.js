import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { InvitePublicResponseSchema, isInviteValid } from '#models/invite.js';

export default async function (fastify, opts) {
  fastify.get(
    '/:id',
    {
      schema: {
        description: 'Returns an Invite by id if valid',
        params: z.object({
          id: z.string().uuid()
        }),
        response: {
          [StatusCodes.OK]: InvitePublicResponseSchema,
          [StatusCodes.GONE]: { description: 'Gone' },
          [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const data = await fastify.prisma.invite.findUnique({
        where: { id },
        include: {
          person: {
            select: { userId: true },
          },
        },
      });
      if (!data) {
        return reply.code(StatusCodes.NOT_FOUND).send();
      }
      if (!isInviteValid(data) || data.person?.userId) {
        return reply.code(StatusCodes.GONE).send();
      }
      return reply.send(data);
    }
  );
}
