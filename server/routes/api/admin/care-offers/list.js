import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPagination } from '#lib/offset-pagination.js';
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
    const { skip, take, slice } = offsetPagination(request.query);
    const records = await findPendingCareOffers(fastify.prisma, {
      plotId: request.query.plotId,
      skip,
      take,
    });
    return reply.code(StatusCodes.OK).send(slice(records, reply));
  });
}
