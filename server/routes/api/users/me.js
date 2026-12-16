import { StatusCodes } from 'http-status-codes';

import { UserResponseSchema } from '#models/user.js';

export default async function (fastify, opts) {
  fastify.get('/me',
    {
      schema: {
        description: 'Returns the currently logged in User object, if any.',
        response: {
          [StatusCodes.OK]: UserResponseSchema,
          [StatusCodes.NO_CONTENT]: { description: 'No content' },
        },
      },
    },
    async function (request, reply) {
      if (request.user?.isActive) {
        return reply.send(request.user);
      }
      return reply.code(StatusCodes.NO_CONTENT).send();
    });
}
