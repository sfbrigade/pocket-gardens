import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { setPaginationHeaders } from '#lib/offset-pagination.js';
import {
  AdminCareOfferListQuerySchema,
  AdminCareOfferSchema,
  findPendingCareOffers,
} from '#models/care-offer.js';

export default async function (fastify) {
  fastify.get('/', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Returns a paginated list of pending care offers for staff review. Use X-Next-Offset for the next page.',
      querystring: AdminCareOfferListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(AdminCareOfferSchema),
        ...fastify.authResponses,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const page = await findPendingCareOffers(fastify.prisma, request.query);
    setPaginationHeaders(reply, page);
    return reply.code(StatusCodes.OK).send(page.records);
  });
}
