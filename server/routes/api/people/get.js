import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import Person from '#models/person.js';

export default async function (fastify, opts) {
  fastify.get(
    '/:id',
    {
      schema: {
        description: 'Returns a Person object by id.',
        params: z.object({
          id: z.string().uuid(),
        }),
        response: {
          [StatusCodes.OK]: Person.DetailResponseSchema,
          [StatusCodes.FORBIDDEN]: z.null(),
          [StatusCodes.NOT_FOUND]: z.null(),
        },
      },
      onRequest: fastify.requireAdmin,
    },
    async function (request, reply) {
      const { id } = request.params;

      const data = await fastify.prisma.person.findUnique({
        where: { id },
        include: {
          homeZip: {
            select: {
              code: true,
            },
          },
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              role: true,
              emailVerified: true,
              banned: true,
            },
          },
          invites: {
            where: { acceptedAt: null, revokedAt: null },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              email: true,
              createdAt: true,
            },
          },
          assignedPlots: {
            select: {
              plot: {
                select: {
                  id: true,
                  name: true,
                  streetAddress: true,
                  stage: true,
                },
              },
            },
          },
        },
      });

      if (!data) {
        return reply.code(StatusCodes.NOT_FOUND).send();
      }

      const pendingInvite = data.user ? null : (data.invites[0] ?? null);

      reply.send({
        id: data.id,
        firstName: data.firstName,
        lastName: data.lastName,
        name: data.name,
        email: data.email,
        phone: data.phone,
        hasAccount: Boolean(data.user),
        hasPendingInvite: Boolean(pendingInvite),
        homeZipCode: data.homeZip?.code ?? null,
        account: data.user ?? null,
        pendingInvite,
        assignedPlots: data.assignedPlots.map(({ plot }) => ({
          id: plot.id,
          name: plot.name,
          streetAddress: plot.streetAddress,
          stage: plot.stage,
        })),
      });
    }
  );
}
