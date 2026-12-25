import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';

import {
  findMaintenanceRecordById,
  formatMaintenanceRecord,
  MaintenanceRecordSchema,
} from '#models/maintenance-record.js';

export default async function (fastify, opts) {
  fastify.get('/:id', {
    onRequest: privateMaintenanceResponse,
    schema: {
      description: 'Returns a maintenance record by id.',
      params: z.strictObject({ id: z.uuid() }),
      response: {
        [StatusCodes.OK]: MaintenanceRecordSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const record = await findMaintenanceRecordById(fastify.prisma, request.params.id, request.user);
    if (!record) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.OK).send(formatMaintenanceRecord(record, request.user));
  });
}
