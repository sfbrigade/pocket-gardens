import { StatusCodes } from 'http-status-codes';

import { PersonCreateSchema, PersonDetailResponseSchema } from '#models/person.js';

export default async function (fastify) {
  fastify.post('/', {
    schema: {
      description: 'Creates a Person without an account.',
      body: PersonCreateSchema,
      response: {
        [StatusCodes.CREATED]: PersonDetailResponseSchema,
        [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    const { firstName, lastName, email, phone, homeZipCode, participationAreas } = request.body;

    const person = await fastify.prisma.$transaction(async (tx) => {
      let homeZipId = null;
      if (homeZipCode) {
        const zipLookup = {
          where: { code: homeZipCode },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: { id: true },
        };
        let zip = await tx.zipCode.findFirst(zipLookup);
        if (!zip) {
          await tx.zipCode.createMany({ data: { code: homeZipCode }, skipDuplicates: true });
          zip = await tx.zipCode.findFirstOrThrow(zipLookup);
        }
        homeZipId = zip.id;
      }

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
