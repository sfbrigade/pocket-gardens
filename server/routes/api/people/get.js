import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { PersonDetailResponseSchema } from '#models/person.js';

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

      return reply.send({
        id: data.id,
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        phone: data.phone,
        hasAccount: Boolean(data.user),
        homeZipCode: data.homeZip?.code ?? null,
        participationAreas: data.participationAreas,
        account: data.user ?? null,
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
