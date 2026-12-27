import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import {
  AdminCareOfferSchema,
  CareOfferConflictSchema,
  CareOfferReviewSchema,
  reviewCareOffer,
} from '#models/care-offer.js';

export default async function (fastify) {
  fastify.patch('/:id', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Confirms or declines a pending care offer.',
      params: z.strictObject({ id: z.uuid() }),
      body: CareOfferReviewSchema,
      response: {
        [StatusCodes.OK]: AdminCareOfferSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: CareOfferConflictSchema,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const result = await reviewCareOffer(fastify.prisma, request.params.id, request.user.id, request.body);
    if (result.kind === 'not_found') return reply.code(StatusCodes.NOT_FOUND).send();
    if (result.kind === 'conflict') {
      return reply.code(StatusCodes.CONFLICT).send({
        code: result.code,
        message: result.message,
        status: result.status,
      });
    }
    return reply.code(StatusCodes.OK).send(result.offer);
  });
}
