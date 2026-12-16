import { StatusCodes } from 'http-status-codes';

import {
  AdminPlantCreateSchema,
  AdminPlantDetailSchema,
  formatAdminPlantDetail,
  savePlant,
} from '#models/plant.js';

export default async function (fastify, opts) {
  fastify.post('/', {
    onRequest: fastify.requireAdmin,
    schema: {
      description: 'Admin only. Create a Plant Library record with a plant name and optional reference information and uploads.',
      body: AdminPlantCreateSchema,
      response: {
        [StatusCodes.UNAUTHORIZED]: { description: 'Unauthorized' },
        [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
        [StatusCodes.CREATED]: AdminPlantDetailSchema,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const record = await savePlant(fastify.prisma, request.log, request.body);
    return reply.code(StatusCodes.CREATED).send(formatAdminPlantDetail(record));
  });
}
