import { ReasonPhrases, StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { ValidationError } from '#lib/validation-error.js';
import {
  findOrCreateHomeZipId,
  findPersonById,
  formatPerson,
  PersonUpdateSchema,
  PersonDetailResponseSchema,
} from '#models/person.js';

export default async function (fastify, opts) {
  fastify.patch('/:id', {
    schema: {
      description: 'Updates a Person object by id.',
      params: z.object({
        id: z.string().uuid(),
      }),
      body: PersonUpdateSchema,
      response: {
        [StatusCodes.OK]: PersonDetailResponseSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: ReasonPhrases.NOT_FOUND },
        [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    const { id } = request.params;

    const existing = await fastify.prisma.person.findUnique({
      where: { id },
      select: {
        firstName: true,
        email: true,
        phone: true,
      },
    });

    if (!existing) {
      return reply.code(StatusCodes.NOT_FOUND).send();
    }

    const { firstName, lastName, email, phone, homeZipCode, participationAreas } = request.body;
    const updates = {};

    if (firstName !== undefined) updates.firstName = firstName.replace(/\s+/g, ' ');
    if (lastName !== undefined) updates.lastName = lastName?.replace(/\s+/g, ' ') || null;
    if (email !== undefined) updates.email = email;
    if (phone !== undefined) updates.phone = phone;
    if (participationAreas !== undefined) updates.participationAreas = participationAreas || null;

    const updated = { ...existing, ...updates };

    if (!updated.firstName?.trim()) {
      throw new ValidationError('firstName', 'Enter a first name.');
    }

    if (!updated.email?.trim() && !updated.phone?.trim()) {
      throw new ValidationError('_form', 'Enter an email address or phone number.');
    }

    const record = await fastify.prisma.$transaction(async (tx) => {
      if (homeZipCode !== undefined) {
        updates.homeZipId = await findOrCreateHomeZipId(tx, homeZipCode);
      }

      const { count } = await tx.person.updateMany({
        where: {
          id,
          firstName: existing.firstName,
          email: existing.email,
          phone: existing.phone,
        },
        data: updates,
      });

      if (count === 0) return null;

      return findPersonById(tx, id);
    });

    if (!record) {
      return reply.code(StatusCodes.CONFLICT).send({
        message: 'The Person information has changed. Reload and review your changes.',
      });
    }

    return reply.send(formatPerson(record));
  });
}
