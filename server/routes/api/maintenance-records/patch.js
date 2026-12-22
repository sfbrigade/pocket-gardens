import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { activities, canViewSensitiveMaintenance, isSensitiveObservations, maintenanceActorId, maintenanceDetailsWhere, requireMaintenanceManager } from '#lib/maintenance-policy.js';
import { maintenanceFingerprint } from '#lib/maintenance-save.js';
import { ValidationError } from '#lib/validation-error.js';
import { cleanupFailedPhotoCopies, cleanupPhotoObjects } from '#lib/photos.js';
import { changeMaintenancePhotos, cleanupMaintenancePhotos } from '#lib/maintenance-photos.js';
import {
  findMaintenanceRecordById, formatMaintenanceRecord, hasMaintenanceContent,
  maintenanceRecordFieldsFromBody, MAINTENANCE_RECORD_SELECT, MaintenanceRecordSchema, MaintenanceRecordUpdateSchema,
  syncMaintenanceRecordPlants,
} from '#models/maintenance-record.js';

const conflict = () => Object.assign(new Error('This update changed since you opened it. Reload and review your changes.'), { statusCode: StatusCodes.CONFLICT });

export default async function (fastify) {
  fastify.patch('/:id', {
    onRequest: requireMaintenanceManager(fastify),
    schema: {
      description: 'Corrects a visit with optimistic concurrency and recoverable photo removal.',
      params: z.object({ id: z.uuid() }),
      body: MaintenanceRecordUpdateSchema,
      response: {
        ...fastify.authResponses,
        [StatusCodes.OK]: MaintenanceRecordSchema.extend({ cleanupPending: z.boolean() }),
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const body = request.body;
    const { id } = request.params;
    const staff = canViewSensitiveMaintenance(request.user);
    if (!staff && body.observations && isSensitiveObservations(body.observations)) return fastify.requireAdmin(request, reply);
    const editable = maintenanceDetailsWhere(request.user);
    const fingerprint = maintenanceFingerprint(body);
    const copied = [];
    let callbackCompleted = false;
    const recover = () => fastify.prisma.maintenanceRecord.findFirst({
      where: { id, ...editable, lastMutationId: body.mutationId, lastMutationFingerprint: fingerprint },
      select: { id: true },
    });
    let outcome = await recover() ? StatusCodes.OK : null;
    if (!outcome) {
      try {
        outcome = await fastify.prisma.$transaction(async (tx) => {
          const existing = await findMaintenanceRecordById(tx, id);
          if (!existing) return StatusCodes.NOT_FOUND;
          if (!staff && isSensitiveObservations(existing.observations)) return StatusCodes.FORBIDDEN;
          if (existing.version !== body.version) throw conflict();
          if (body.activity?.some((value) => !activities.includes(value) && !existing.activity.includes(value))) throw new ValidationError('activity', 'Choose a supported activity');
          if (body.photos?.length > 4 && (body.photos.some(({ upload }) => upload) || body.photos.length > existing.photos.length)) throw new ValidationError('photos', 'Attach up to four photos');
          if (hasMaintenanceContent(existing) && !hasMaintenanceContent({ ...existing, ...body })) throw new ValidationError('notes', 'Keep an activity, observation, plant, photo, or note');
          const updated = await tx.maintenanceRecord.updateMany({
            where: { id: existing.id, version: body.version, ...editable },
            data: {
              ...maintenanceRecordFieldsFromBody(body),
              version: { increment: 1 },
              editedAt: new Date(),
              lastMutationId: body.mutationId,
              lastMutationFingerprint: fingerprint,
              lastChangedById: maintenanceActorId(request.user),
            },
          });
          if (!updated.count) throw conflict();
          if (body.plants !== undefined) await syncMaintenanceRecordPlants(tx, existing.id, body.plants, existing.plants);
          if (body.photos !== undefined) await changeMaintenancePhotos(tx, existing, body.photos, { retainUpload: true, onCopyTarget: (key) => copied.push(key) });
          callbackCompleted = true;
          return StatusCodes.OK;
        }, { timeout: 60000 });
      } catch (error) {
        await cleanupFailedPhotoCopies(copied, request.log, { error, callbackCompleted });
        if (!await recover()) throw error;
        outcome = StatusCodes.OK;
      }
    }
    if (outcome === StatusCodes.FORBIDDEN) return fastify.requireAdmin(request, reply);
    if (outcome === StatusCodes.NOT_FOUND) return reply.code(outcome).send();
    await cleanupPhotoObjects((body.photos ?? []).flatMap(({ upload }) => upload ? [`_uploads/${upload}`] : []), request.log);
    // Cleanup failures must not turn an already-committed correction into a 500.
    try { await cleanupMaintenancePhotos(fastify.prisma, request.log, { recordId: id }); } catch (error) { request.log.warn({ err: error }, 'Maintenance cleanup remains pending'); }
    const current = await fastify.prisma.maintenanceRecord.findFirst({
      where: { id, deletedAt: null },
      select: {
        ...MAINTENANCE_RECORD_SELECT,
        lastMutationId: true,
        lastMutationFingerprint: true,
        _count: { select: { photos: { where: { pendingRemovalAt: { not: null } } } } },
      },
    });
    if (!current) return reply.code(StatusCodes.NOT_FOUND).send();
    if (current.lastMutationId !== body.mutationId || current.lastMutationFingerprint !== fingerprint) throw conflict();
    return reply.code(StatusCodes.OK).send({ ...formatMaintenanceRecord(current, request.user), cleanupPending: current._count.photos > 0 });
  });
}
