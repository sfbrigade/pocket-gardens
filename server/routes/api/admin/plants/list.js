import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { browsePlantsAlphabetically, searchPlants } from '#lib/plant-search.js';
import {
  ADMIN_PLANT_LIST_INCLUDE,
  AdminPlantSchema,
  formatAdminPlant,
} from '#models/plant.js';

const DEFAULT_PAGE_SIZE = 25;
const MAX_OFFSET = 2147483647;

const ListQuerySchema = z.strictObject({
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().nonnegative().max(MAX_OFFSET).optional(),
  search: z.string().trim().min(1).max(200).refine((value) => !value.includes('\0'), 'Invalid search text').optional(),
});

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a paginated staff Plant Library list. Use X-Next-Offset for the next page.',
      querystring: ListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(AdminPlantSchema),
        [StatusCodes.FORBIDDEN]: z.null(),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const pageSize = request.query.pageSize ?? DEFAULT_PAGE_SIZE;
    const skip = request.query.offset ?? 0;

    const records = request.query.search
      ? await searchPlants(fastify.prisma, {
        search: request.query.search,
        skip,
        take: pageSize + 1,
        include: ADMIN_PLANT_LIST_INCLUDE,
      })
      : await browsePlantsAlphabetically(fastify.prisma, {
        skip,
        take: pageSize + 1,
        include: ADMIN_PLANT_LIST_INCLUDE,
      });

    const hasMore = records.length > pageSize;
    const page = hasMore ? records.slice(0, pageSize) : records;
    if (hasMore && skip + pageSize <= MAX_OFFSET) {
      reply.header('X-Next-Offset', String(skip + pageSize));
    }
    reply.send(page.map(formatAdminPlant));
  });
}
