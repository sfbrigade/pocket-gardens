import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { offsetPagination } from '#lib/offset-pagination.js';

import { browsePlantsAlphabetically, searchPlants } from '#lib/plant-search.js';
import {
  ADMIN_PLANT_LIST_INCLUDE,
  AdminPlantSchema,
  formatAdminPlant,
  PLANT_PAGINATION_LIMITS,
  PlantListQuerySchema,
} from '#models/plant.js';

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a paginated staff Plant Library list. Use X-Next-Offset for the next page.',
      querystring: PlantListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(AdminPlantSchema),
        [StatusCodes.UNAUTHORIZED]: { description: 'Unauthorized' },
        [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const { skip, take, slice } = offsetPagination(request.query, PLANT_PAGINATION_LIMITS);

    const records = request.query.search
      ? await searchPlants(fastify.prisma, {
        search: request.query.search,
        skip,
        take,
        include: ADMIN_PLANT_LIST_INCLUDE,
      })
      : await browsePlantsAlphabetically(fastify.prisma, {
        skip,
        take,
        include: ADMIN_PLANT_LIST_INCLUDE,
      });

    return reply.send(slice(records, reply).map(formatAdminPlant));
  });
}
