import { StatusCodes } from 'http-status-codes';

import { findOrCreateHomeZipId, PersonCreateSchema, PersonDetailResponseSchema } from '#models/person.js';

export default async function (fastify) {
  fastify.post('/', {
    schema: {
      description: 'Creates a Person without an account.',
      body: PersonCreateSchema,
      response: {
        [StatusCodes.CREATED]: PersonDetailResponseSchema,
        ...fastify.authResponses,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    const { firstName, lastName, email, phone, homeZipCode, participationAreas } = request.body;

    const person = await fastify.prisma.$transaction(async (tx) => {
      const homeZipId = await findOrCreateHomeZipId(tx, homeZipCode);

      return tx.person.create({
        data: {
          firstName,
          lastName,
          email,
          phone,
          homeZipId,
          participationAreas,
        },
      });
    });

    return reply.code(StatusCodes.CREATED).send({
      id: person.id,
      firstName: person.firstName,
      lastName: person.lastName,
      email: person.email,
      phone: person.phone,
      hasAccount: false,
      hasPendingInvite: false,
      homeZipCode,
      participationAreas: person.participationAreas,
      account: null,
      pendingInvite: null,
      assignedPlots: [],
    });
  });
}
