import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { InviteAttributesSchema, InviteResponseSchema, sendInviteEmail } from '#models/invite.js';

const deliveryError = { message: 'Unable to send invitation email. Please try again.' };

export default async function (fastify, opts) {
  fastify.post('/',
    {
      schema: {
        description: 'Creates a new Invite and sends it via email.',
        body: InviteAttributesSchema.refine(
          ({ personId, intendedRole }) => intendedRole !== 'admin' || personId,
          { path: ['intendedRole'], message: 'Select a Person before inviting them as Staff/Admin.' }
        ),
        response: {
          ...fastify.authResponses,
          [StatusCodes.CREATED]: InviteResponseSchema,
          [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
          [StatusCodes.NOT_FOUND]: z.object({ message: z.string() }),
          [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
          [StatusCodes.SERVICE_UNAVAILABLE]: z.object({ message: z.string() }),
        },
      },
      onRequest: fastify.requireAdmin
    },
    async function (request, reply) {
      const { firstName, lastName, email, message, personId, intendedRole } = request.body;
      if (personId) {
        const person = await fastify.prisma.person.findUnique({
          where: { id: personId },
          select: { id: true, userId: true },
        });
        if (!person) {
          return reply.code(StatusCodes.NOT_FOUND).send({ message: 'Person not found.' });
        }
        if (person.userId) {
          return reply.code(StatusCodes.CONFLICT).send({ message: 'This person already has a linked account.' });
        }
      }
      if (process.env.SMTP_ENABLED !== 'true') {
        return reply.code(StatusCodes.SERVICE_UNAVAILABLE).send(deliveryError);
      }
      const data = await fastify.prisma.invite.create({
        data: { firstName, lastName, email, message, personId, intendedRole, createdById: request.user.id },
      });
      try {
        await sendInviteEmail(data);
      } catch {
        request.log.warn('Invitation email delivery failed.');
        await fastify.prisma.invite.deleteMany({
          where: { id: data.id, acceptedAt: null, revokedAt: null },
        });
        return reply.code(StatusCodes.SERVICE_UNAVAILABLE).send(deliveryError);
      }
      return reply.code(StatusCodes.CREATED).send(data);
    });
}
