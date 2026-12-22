import { StatusCodes } from 'http-status-codes';
import crypto from 'node:crypto';
import { z } from 'zod';
import { requireMaintenanceCreator, validateNewVisit } from '#lib/maintenance-policy.js';
import { maintenanceFingerprint, replayMaintenanceCreate } from '#lib/maintenance-save.js';
import { ValidationError } from '#lib/validation-error.js';
import { cleanupFailedPhotoCopies, cleanupPhotoObjects } from '#lib/photos.js';
import { findPlotByPublicId } from '#models/plot.js';
import {
  findMaintenanceRecordById, formatMaintenanceRecord, maintenanceRecordFieldsFromBody,
  MaintenanceRecordCreateSchema, MaintenanceRecordSchema, syncMaintenanceRecordPhotos,
  syncMaintenanceRecordPlants,
} from '#models/maintenance-record.js';

async function contributorCreditKind (tx, plotId, contributor) {
  if (!contributor) return 'anonymous';
  if (contributor.isAdmin) return 'admin';
  const assignment = await tx.plotAssignedVolunteer.findFirst({
    where: { plotId, person: { userId: contributor.id } },
    select: { plotId: true },
  });
  return assignment ? 'carer' : 'community';
}

export default async function (fastify) {
  fastify.post('/', {
    onRequest: requireMaintenanceCreator(fastify),
    schema: {
      description: 'Creates a visit, safely replaying the same submitted draft.',
      body: MaintenanceRecordCreateSchema,
      response: {
        ...fastify.authResponses,
        [StatusCodes.OK]: MaintenanceRecordSchema,
        [StatusCodes.CREATED]: MaintenanceRecordSchema,
        [StatusCodes.CONFLICT]: z.object({ message: z.string() }),
        [StatusCodes.GONE]: z.object({ message: z.string() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    if (await replayMaintenanceCreate(fastify.prisma, request.body, reply, request.user)) return reply;
    const contributor = request.user?.canContribute ? request.user : null;
    const copied = [];
    let callbackCompleted = false;
    try {
      const record = await fastify.prisma.$transaction(async (tx) => {
        const { plotId, ...body } = request.body;
        const plot = await findPlotByPublicId(tx, plotId, { select: { id: true, stage: true } });
        if (!plot) throw new ValidationError('plotId', 'Garden not found');
        validateNewVisit(plot, body);
        const created = await tx.maintenanceRecord.create({
          data: {
            airtableId: `pg_${crypto.randomUUID()}`,
            ...maintenanceRecordFieldsFromBody(body),
            plotId: plot.id,
            submissionId: body.submissionId,
            submissionFingerprint: maintenanceFingerprint(request.body),
            creditKind: await contributorCreditKind(tx, plot.id, contributor),
            createdById: contributor?.id ?? null,
          },
        });
        if (body.plants) await syncMaintenanceRecordPlants(tx, created.id, body.plants);
        if (body.photos) await syncMaintenanceRecordPhotos(tx, created.id, body.photos, { retainUpload: true, onCopyTarget: (key) => copied.push(key) });
        // Uploads can take time. Prevent a stage change between the final
        // eligibility check and the commit, without locking during copies.
        const [currentPlot] = await tx.$queryRaw`SELECT "stage" FROM "Plot" WHERE id = ${plot.id}::uuid FOR SHARE`;
        validateNewVisit(currentPlot, body);
        const saved = await findMaintenanceRecordById(tx, created.id);
        callbackCompleted = true;
        return saved;
      }, { timeout: 60000 });
      await cleanupPhotoObjects((request.body.photos ?? []).map(({ upload }) => `_uploads/${upload}`), request.log);
      return reply.code(StatusCodes.CREATED).send(formatMaintenanceRecord(record, request.user));
    } catch (error) {
      await cleanupFailedPhotoCopies(copied, request.log, { error, callbackCompleted });
      if (await replayMaintenanceCreate(fastify.prisma, request.body, reply, request.user)) return reply;
      throw error;
    }
  });
}
