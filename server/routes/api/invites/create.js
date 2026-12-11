import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import Invite from '#models/invite.js';

export default async function (fastify, opts) {
  fastify.post('/',
    {
      schema: {
        description: 'Creates a new Invite and sends it via email.',
        body: Invite.AttibutesSchema,
        response: {
          [StatusCodes.CREATED]: Invite.ResponseSchema,
          [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
          [StatusCodes.NOT_FOUND]: z.object({ message: z.string() }).nullable(),
        },
      },
      onRequest: fastify.requireAdmin
    },
    async function (request, reply) {
      const { firstName, lastName, email, message, personId } = request.body;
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
      const data = await fastify.prisma.invite.create({
        data: { firstName, lastName, email, message, personId, createdById: request.user.id },
      });
      const invite = new Invite(data);
      await invite.sendInviteEmail();
      return reply.code(StatusCodes.CREATED).send(data);
    });
}
