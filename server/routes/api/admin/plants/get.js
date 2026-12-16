import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import {
  ADMIN_PLANT_DETAIL_INCLUDE,
  AdminPlantDetailSchema,
  findPlantById,
  formatAdminPlantDetail,
} from '#models/plant.js';

export default async function (fastify, opts) {
  fastify.get('/:id', {
    schema: {
      description: 'Returns a staff Plant Library record by id, including derived garden links.',
      params: z.object({
        id: z.string().uuid(),
      }),
      response: {
        [StatusCodes.OK]: AdminPlantDetailSchema,
        [StatusCodes.UNAUTHORIZED]: { description: 'Unauthorized' },
        [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: fastify.requireAdmin,
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const record = await findPlantById(fastify.prisma, request.params.id, ADMIN_PLANT_DETAIL_INCLUDE);
    if (!record) {
      return reply.code(StatusCodes.NOT_FOUND).send();
    }
    return reply.send(formatAdminPlantDetail(record));
  });
}
