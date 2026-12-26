import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { AdminCareOfferSchema, findAdminCareOfferById } from '#models/care-offer.js';

export default async function (fastify) {
  fastify.get('/:id', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Returns a single care offer for staff review verification.',
      params: z.strictObject({ id: z.uuid() }),
      response: {
        [StatusCodes.OK]: AdminCareOfferSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const offer = await findAdminCareOfferById(fastify.prisma, request.params.id);
    if (!offer) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.OK).send(offer);
  });
}
