import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { InviteResponseSchema, isInviteValid, sendInviteEmail } from '#models/invite.js';

export default async function (fastify, opts) {
  fastify.patch('/:id/resend',
    {
      schema: {
        description: 'Resends an Invite by email.',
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
      let data = await fastify.prisma.invite.findUnique({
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
      await sendInviteEmail(data);
      data = await fastify.prisma.invite.update({
        where: { id },
        data: { updatedAt: new Date() },
      });
      return reply.send(data);
    });
}
