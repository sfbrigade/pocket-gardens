import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { findPlantById, formatPlantDetail, PlantDetailSchema } from '#models/plant.js';

export default async function (fastify, opts) {
  fastify.get('/:id', {
    schema: {
      description: 'Returns a plant with its characteristics, general care instructions and ordered photos.',
      params: z.object({
        id: z.string().uuid(),
      }),
      response: {
        [StatusCodes.OK]: PlantDetailSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const record = await findPlantById(fastify.prisma, request.params.id);
    if (!record) {
      return reply.code(StatusCodes.NOT_FOUND).send();
    }
    return reply.send(formatPlantDetail(record));
  });
}
