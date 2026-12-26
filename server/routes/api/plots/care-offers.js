import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import {
  CareOfferConflictSchema,
  CareOfferCreateSchema,
  getMemberCareOfferStatus,
  MemberCareOfferStatusSchema,
  submitCareOffer,
  withdrawCareOffer,
} from '#models/care-offer.js';

const plotParams = z.object({ id: z.string().min(1) });
const offerParams = z.object({ id: z.string().min(1), offerId: z.uuid() });

export default async function (fastify) {
  fastify.get('/:id/care-offer', {
    onRequest: [privateMaintenanceResponse, fastify.requireContributor],
    schema: {
      description: 'Returns the signed-in member’s care offer status and current carer assignment for a garden.',
      params: plotParams,
      response: {
        [StatusCodes.OK]: MemberCareOfferStatusSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
      },
    },
  }, async (request, reply) => {
    const status = await getMemberCareOfferStatus(fastify.prisma, request.params.id, request.user);
    if (!status) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.OK).send(status);
  });

  fastify.post('/:id/care-offers', {
    onRequest: [privateMaintenanceResponse, fastify.requireContributor],
    schema: {
      description: 'Submit an offer with a new submission ID. Include previousOfferId when offering again. Retries and stale attempts return the current status.',
      params: plotParams,
      body: CareOfferCreateSchema,
      response: {
        [StatusCodes.CREATED]: MemberCareOfferStatusSchema,
        [StatusCodes.OK]: MemberCareOfferStatusSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: CareOfferConflictSchema,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const result = await submitCareOffer(fastify.prisma, request.params.id, request.user, request.body);
    if (result.kind === 'not_found') return reply.code(StatusCodes.NOT_FOUND).send();
    if (result.kind === 'conflict') {
      return reply.code(StatusCodes.CONFLICT).send({ code: result.code, message: result.message });
    }
    const statusCode = result.kind === 'created' ? StatusCodes.CREATED : StatusCodes.OK;
    return reply.code(statusCode).send(result.status);
  });

  fastify.post('/:id/care-offers/:offerId/withdraw', {
    onRequest: [privateMaintenanceResponse, fastify.requireContributor],
    schema: {
      description: 'Withdraws a pending care offer submitted by the signed-in member.',
      params: offerParams,
      response: {
        [StatusCodes.OK]: MemberCareOfferStatusSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: CareOfferConflictSchema,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const result = await withdrawCareOffer(fastify.prisma, request.params.id, request.params.offerId, request.user);
    if (result.kind === 'not_found') return reply.code(StatusCodes.NOT_FOUND).send();
    if (result.kind === 'conflict') {
      return reply.code(StatusCodes.CONFLICT).send({ code: result.code, message: result.message, status: result.status });
    }
    return reply.code(StatusCodes.OK).send(result.status);
  });
}
