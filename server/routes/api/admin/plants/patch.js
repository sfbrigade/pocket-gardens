import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import {
  AdminPlantDetailSchema,
  AdminPlantUpdateSchema,
  formatAdminPlantDetail,
  savePlant,
} from '#models/plant.js';

export default async function (fastify, opts) {
  fastify.patch('/:id', {
    onRequest: fastify.requireAdmin,
    schema: {
      description: 'Admin only. Send at least one changed field. Keep a nonblank plant name. Omit fields to preserve them, use null to clear optional text. Photos replace the ordered gallery with retained ids and new uploads. Use [] to clear it.',
      params: z.object({
        id: z.string().uuid(),
      }),
      body: AdminPlantUpdateSchema,
      response: {
        [StatusCodes.UNAUTHORIZED]: { description: 'Unauthorized' },
        [StatusCodes.FORBIDDEN]: { description: 'Forbidden' },
        [StatusCodes.OK]: AdminPlantDetailSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const record = await savePlant(fastify.prisma, request.log, request.body, request.params.id);
    if (!record) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.send(formatAdminPlantDetail(record));
  });
}
