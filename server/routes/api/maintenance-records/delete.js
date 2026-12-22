import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { canViewSensitiveMaintenance, isSensitiveObservations, maintenanceActorId, PUBLIC_MAINTENANCE_WHERE, requireMaintenanceManager } from '#lib/maintenance-policy.js';

export default async function (fastify) {
  fastify.delete('/:id', {
    onRequest: requireMaintenanceManager(fastify),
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
    reply.header('Cache-Control', 'private, no-store');
    const { id } = request.params;
    const staff = canViewSensitiveMaintenance(request.user);
    const editable = staff ? { deletedAt: null } : PUBLIC_MAINTENANCE_WHERE;
    let changed;
    let writeError;
    try {
      changed = await fastify.prisma.maintenanceRecord.updateMany({
        where: { id, version: request.body.version, ...editable },
        data: { deletedAt: new Date(), version: { increment: 1 }, lastChangedById: maintenanceActorId(request.user) },
      });
    } catch (error) {
      writeError = error;
    }
    if (changed?.count) return reply.code(StatusCodes.NO_CONTENT).send();

    // A write error may mean the update committed and its acknowledgment was lost.
    const existing = await fastify.prisma.maintenanceRecord.findUnique({
      where: { id },
      select: { deletedAt: true, observations: true },
    });
    if (!staff && existing && isSensitiveObservations(existing.observations)) return fastify.requireAdmin(request, reply);
    if (existing?.deletedAt) return reply.code(StatusCodes.NO_CONTENT).send();
    if (!changed) throw writeError;
    if (!existing) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.CONFLICT).send({ message: 'This update changed since you opened it. Refresh the history and review it before deleting.' });
  });
}
