import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { offsetPagination } from '#lib/offset-pagination.js';
import { searchPlants } from '#lib/plant-search.js';

import {
  formatPlant,
  PLANT_PHOTOS_INCLUDE,
  PlantSchema,
  PLANT_PAGINATION_LIMITS,
  PlantListQuerySchema,
} from '#models/plant.js';

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a paginated list of Plants. Use X-Next-Offset for the next page.',
      querystring: PlantListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(PlantSchema),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const { skip, take, slice } = offsetPagination(request.query, PLANT_PAGINATION_LIMITS);

    const records = request.query.search
      ? await searchPlants(fastify.prisma, { search: request.query.search, skip, take })
      : await fastify.prisma.plant.findMany({
        include: PLANT_PHOTOS_INCLUDE,
        orderBy: { id: 'asc' },
        skip,
        take,
      });

    reply.send(slice(records, reply).map(formatPlant));
  });
}
