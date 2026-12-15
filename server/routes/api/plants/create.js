import { z } from 'zod';
import { StatusCodes } from 'http-status-codes';

import { formatPlantDetail, PlantCreateFieldsSchema, PlantDetailSchema, savePlant } from '#models/plant.js';

export default async function (fastify, opts) {
  fastify.post('/', {
    onRequest: fastify.requireAdmin,
    schema: {
      description: 'Admin only. Create a library plant with a plant name and optional reference information and uploads.',
      body: PlantCreateFieldsSchema,
      response: {
        [StatusCodes.UNAUTHORIZED]: z.null(),
        [StatusCodes.FORBIDDEN]: z.null(),
        [StatusCodes.CREATED]: PlantDetailSchema,
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const record = await savePlant(fastify.prisma, request.log, request.body);
    return reply.code(StatusCodes.CREATED).send(formatPlantDetail(record));
  });
}
