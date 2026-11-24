import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { formatPerson, PERSON_DETAIL_INCLUDE, PersonUpdateSchema, PersonDetailResponseSchema } from '#models/person.js';

export default async function (fastify, opts) {
  fastify.patch(
    '/:id',
    {
      schema: {
        description: 'Updates a Person object by id.',
        params: z.object({
          id: z.string().uuid(),
        }),
        body: PersonUpdateSchema,
        response: {
          [StatusCodes.OK]: PersonDetailResponseSchema,
          [StatusCodes.FORBIDDEN]: z.null(),
          [StatusCodes.NOT_FOUND]: z.null(),
          [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
        },
      },
      onRequest: fastify.requireAdmin,
    },
    async function (request, reply) {
      const { id } = request.params;

      const existing = await fastify.prisma.person.findUnique({
        where: { id },
        select: {
          id: true,
        },
      });

      if (!existing) {
        return reply.code(StatusCodes.NOT_FOUND).send();
      }

      const data = await fastify.prisma.person.update({
        where: { id },
        data: request.body,
        include: PERSON_DETAIL_INCLUDE,
      });

      reply.send(formatPerson(data));
    }
  );
}
