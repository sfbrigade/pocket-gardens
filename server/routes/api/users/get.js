import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { UserResponseSchema, formatUser } from '#models/user.js';

export default async function (fastify, opts) {
  fastify.get(
    '/:id',
    {
      schema: {
        description: 'Returns a User object by id.',
        params: z.object({
          id: z.string().uuid()
        }),
        response: {
          [StatusCodes.OK]: UserResponseSchema,
          [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
          [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        },
      },
      onRequest: fastify.requireUser
    },
    async (request, reply) => {
      const { id } = request.params;
      const data = await fastify.prisma.user.findUnique({
        where: { id },
      });
      if (!data) {
        return reply.code(StatusCodes.NOT_FOUND).send();
      }
      if (data.id !== request.user.id && !request.user.isAdmin) {
        return reply.code(StatusCodes.FORBIDDEN).send();
      }
      return reply.send(formatUser(data));
    }
  );
}
