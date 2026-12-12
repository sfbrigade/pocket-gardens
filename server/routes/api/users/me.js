import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { UserResponseSchema } from '#models/user.js';

export default async function (fastify, opts) {
  fastify.get('/me',
    {
      schema: {
        description: 'Returns the currently logged in User object, if any.',
        response: {
          [StatusCodes.OK]: UserResponseSchema,
          [StatusCodes.NO_CONTENT]: z.null(),
        },
      },
    },
    async function (request, reply) {
      if (request.user?.isActive) {
        return reply.send(request.user.toJSON());
      }
      return reply.status(StatusCodes.NO_CONTENT).send();
    });
}
