import { ReasonPhrases, StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { ValidationError } from '#lib/validation-error.js';
import {
  findOrCreateHomeZipId,
  formatPerson,
  PERSON_DETAIL_INCLUDE,
  PersonUpdateSchema,
  PersonDetailResponseSchema,
} from '#models/person.js';

export default async function (fastify, opts) {
  fastify.patch('/:id', {
    schema: {
      description: 'Updates a Person object by id.',
      params: z.object({
        id: z.uuid(),
      }),
      body: PersonUpdateSchema,
      response: {
        [StatusCodes.OK]: PersonDetailResponseSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: ReasonPhrases.NOT_FOUND },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    const { id } = request.params;
    const { homeZipCode, ...updates } = request.body;

    const record = await fastify.prisma.$transaction(async (tx) => {
      const [existing] = await tx.$queryRaw`
        SELECT "firstName", "email", "phone"
        FROM "Person"
        WHERE id = ${id}::uuid
        FOR UPDATE
      `;

      if (!existing) return null;

      const updated = { ...existing, ...updates };

      if (!updated.firstName?.trim()) {
        throw new ValidationError('firstName', 'Enter a first name.');
      }

      if (!updated.email?.trim() && !updated.phone?.trim()) {
        throw new ValidationError('_form', 'Enter an email address or phone number.');
      }

      if (homeZipCode !== undefined) {
        updates.homeZipId = await findOrCreateHomeZipId(tx, homeZipCode);
      }

      return tx.person.update({
        where: { id },
        data: updates,
        include: PERSON_DETAIL_INCLUDE,
      });
    });

    if (!record) {
      return reply.code(StatusCodes.NOT_FOUND).send();
    }

    return reply.send(formatPerson(record));
  });
}
