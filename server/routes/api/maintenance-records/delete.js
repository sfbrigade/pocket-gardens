import { visibleMaintenancePlotWhere } from '#lib/plot-lifecycle.js';
import { ValidationError } from '#lib/validation-error.js';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import {
  lockVisitGarden, canViewSensitiveMaintenance, hasSensitiveObservation, maintenanceActorId, maintenanceDetailsWhere,
  privateMaintenanceResponse, requireMaintenanceManager,
} from '#lib/maintenance-policy.js';

export default async function (fastify) {
  fastify.delete('/:id', {
    onRequest: [privateMaintenanceResponse, requireMaintenanceManager(fastify)],
    schema: {
      description: 'Withdraws an update while retaining its data and attached photos.',
      params: z.object({ id: z.uuid() }),
      body: z.strictObject({ version: z.number().int().positive() }),
      response: {
        [StatusCodes.NO_CONTENT]: { description: 'No content' },
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const staff = canViewSensitiveMaintenance(request.user);
    const editable = maintenanceDetailsWhere(request.user);
    let changed;
    let writeError;
    try {
      changed = await fastify.prisma.$transaction(async tx => {
        const existing = await tx.maintenanceRecord.findUnique({
          where: { id, ...visibleMaintenancePlotWhere(request.user) },
          select: { plotId: true, deletedAt: true },
        });
        if (!existing || existing.deletedAt) return { count: 0 };
        await lockVisitGarden(tx, existing.plotId);
        return tx.maintenanceRecord.updateMany({
          where: { id, version: request.body.version, ...editable },
          data: { deletedAt: new Date(), version: { increment: 1 }, lastChangedById: maintenanceActorId(request.user) },
        });
      });
    } catch (error) {
      if (error instanceof ValidationError) throw error;
      writeError = error;
    }
    if (changed?.count) return reply.code(StatusCodes.NO_CONTENT).send();

    // A write error may mean the update committed and its acknowledgment was lost.
    const existing = await fastify.prisma.maintenanceRecord.findUnique({
      where: { id, ...visibleMaintenancePlotWhere(request.user) },
      select: { deletedAt: true, observations: true },
    });
    if (existing?.deletedAt) return reply.code(StatusCodes.NO_CONTENT).send();
    if (!staff && existing && hasSensitiveObservation(existing.observations)) return fastify.requireAdmin(request, reply);
    if (!changed) throw writeError;
    if (!existing) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.CONFLICT).send({ message: 'This update changed since you opened it. Refresh the history and review it before deleting.' });
  });
}
