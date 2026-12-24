import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { findPersonById, formatPerson, PersonDetailResponseSchema } from '#models/person.js';

export default async function (fastify, opts) {
  fastify.get(
    '/:id',
    {
      schema: {
        description: 'Returns a Person object by id.',
        params: z.object({
          id: z.uuid(),
        }),
        response: {
          [StatusCodes.OK]: PersonDetailResponseSchema,
          ...fastify.authResponses,
          [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        },
      },
      onRequest: fastify.requireAdmin,
    },
    async function (request, reply) {
      const { id } = request.params;

      const data = await findPersonById(fastify.prisma, id);

      if (!data) {
        return reply.code(StatusCodes.NOT_FOUND).send();
      }

      return reply.send(formatPerson(data));
    }
  );
}
