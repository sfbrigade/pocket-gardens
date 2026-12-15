import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';

import { browsePlantsAlphabetically, searchPlants } from '#lib/plant-search.js';
import {
  ADMIN_PLANT_LIST_INCLUDE,
  AdminPlantSchema,
  formatAdminPlant,
} from '#models/plant.js';

const paginationLimits = { maxOffset: 2147483647 };

const ListQuerySchema = z.strictObject({
  ...offsetPaginationFields(paginationLimits),
  search: z.string().trim().min(1).max(200).refine((value) => !value.includes('\0'), 'Invalid search text').optional(),
});

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a paginated staff Plant Library list. Use X-Next-Offset for the next page.',
      querystring: ListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(AdminPlantSchema),
        [StatusCodes.UNAUTHORIZED]: z.null(),
        [StatusCodes.FORBIDDEN]: z.null(),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const { skip, take, slice } = offsetPagination(request.query, paginationLimits);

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

    reply.send(slice(records, reply).map(formatAdminPlant));
  });
}
