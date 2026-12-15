import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { PersonCreateSchema, PersonDetailResponseSchema } from '#models/person.js';

export default async function (fastify) {
  fastify.post('/', {
    schema: {
      description: 'Creates a Person without an account.',
      body: PersonCreateSchema,
      response: {
        [StatusCodes.CREATED]: PersonDetailResponseSchema,
        [StatusCodes.FORBIDDEN]: z.null(),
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
          firstName: firstName.replace(/\s+/g, ' '),
          lastName: lastName?.replace(/\s+/g, ' ') || null,
          email: email || null,
          phone: phone || null,
          homeZipId,
          participationAreas: participationAreas || null,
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
      homeZipCode: homeZipCode || null,
      participationAreas: person.participationAreas,
      account: null,
      pendingInvite: null,
      assignedPlots: [],
    });
  });
}
