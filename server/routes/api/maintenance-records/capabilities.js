import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import {
  activities, allowsAnonymousMaintenance, canCreateMaintenance, canManageMaintenance,
  canViewSensitiveMaintenance, observations, privateMaintenanceResponse, sensitiveObservations, today,
} from '#lib/maintenance-policy.js';

export default async function (fastify) {
  fastify.get('/capabilities', {
    onRequest: privateMaintenanceResponse,
    schema: {
      response: {
        [StatusCodes.OK]: z.object({
          canCreate: z.boolean(),
          canManage: z.boolean(),
          canManageSensitive: z.boolean(),
          allowAnonymous: z.boolean(),
          activities: z.array(z.string()),
          observations: z.array(z.string()),
          sensitiveObservations: z.array(z.string()),
          today: z.string(),
        }),
      },
    },
  }, async (request, reply) => {
    return reply.code(StatusCodes.OK).send({
      canCreate: canCreateMaintenance(request.user),
      canManage: canManageMaintenance(request.user),
      canManageSensitive: canViewSensitiveMaintenance(request.user),
      allowAnonymous: allowsAnonymousMaintenance(),
      activities,
      observations,
      sensitiveObservations,
      today: today(),
    });
  });
}
