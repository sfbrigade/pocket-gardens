import { PhotoUploadError } from '#lib/photo-upload.js';
import { StatusCodes } from 'http-status-codes';
import { createPlotPlants } from '#models/plot-plant.js';
import { createPlotCarers } from '#models/plot-carer.js';
import { z } from 'zod';
import { submissionFingerprint, findSubmission } from '#lib/plot-submission.js';
import { plotNoteAuthorChanges } from '#lib/plot-editing.js';
import { cleanupPhotoObjects } from '#lib/photos.js';

import {
  formatGardenId,
  formatPlot,
  GardenIdSchema,
  allowsAnonymousPlotCreation,
  plotFieldsFromBody,
  PlotCreateSchema,
  PlotDetailSchema,
  reloadPlotDetails,
  syncPlotPhotos,
} from '#models/plot.js';

export default async function (fastify, opts) {
  fastify.post('/', {
    schema: {
      description: 'Creates a new Plot.',
      body: PlotCreateSchema,
      response: {
        [StatusCodes.CREATED]: PlotDetailSchema,
        [StatusCodes.OK]: PlotDetailSchema,
        [StatusCodes.CONFLICT]: z.strictObject({ message: z.string(), plotId: GardenIdSchema }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: async (request, reply) => {
      if (!allowsAnonymousPlotCreation()) return fastify.requireContributor(request, reply);
    },
  }, async function (request, reply) {
    if (request.body.carerUserIds?.length || request.body.staffPermissionNotes !== undefined) {
      await fastify.requireAdmin(request, reply);
      if (reply.sent) return;
    }
    const fields = plotFieldsFromBody(request.body);
    const createdById = request.user?.canContribute ? request.user.id : null;
    fields.mapCoordinates = `${fields.latitude}, ${fields.longitude}`;
    const { Photos, submissionId } = request.body;
    const fingerprint = submissionFingerprint(request.body, fields);
    const replay = (existing) => existing.submissionFingerprint === fingerprint
      ? reply.code(StatusCodes.OK).send(formatPlot(existing))
      : reply.code(StatusCodes.CONFLICT).send({ message: 'This draft has already been saved with different values.', plotId: formatGardenId(existing.id) });
    const existing = await findSubmission(fastify.prisma, submissionId);
    if (existing) return replay(existing);
    const copied = [];
    let pendingCommitId;
    let record;
    try {
      record = await fastify.prisma.$transaction(async (tx) => {
        const created = await tx.plot.create({
          data: {
            ...fields,
            createdById,
            ...plotNoteAuthorChanges(fields, createdById),
            submissionId,
            submissionFingerprint: submissionId ? fingerprint : undefined,
          },
        });
        if (!fields.name) {
          const name = [fields.streetAddress, formatGardenId(created.id)].filter(Boolean).join(' · ');
          await tx.plot.update({ where: { id: created.id }, data: { name } });
        }
        await createPlotPlants(tx, created, request.body.plants);
        await createPlotCarers(tx, created.id, request.body.carerUserIds);
        if (Photos !== undefined) {
          await syncPlotPhotos(tx, created.id, Photos, { retainUpload: true, onCopyTarget: (key) => copied.push(key) });
        }
        const details = await reloadPlotDetails(tx, created.id);
        pendingCommitId = created.id;
        return details;
      }, { timeout: 60000 });
    } catch (error) {
      if (!pendingCommitId) {
        // A failed callback never requests COMMIT, so its copies can be removed.
        await cleanupPhotoObjects(copied, request.log);
        if (error.code === 'P2002' && submissionId) {
          const winner = await findSubmission(fastify.prisma, submissionId);
          if (winner) return replay(winner);
        }
        if (['NoSuchKey', 'NotFound'].includes(error.name)) {
          // Another concurrent request may have committed and removed staging.
          const winner = await findSubmission(fastify.prisma, submissionId);
          if (winner) return replay(winner);
          throw new PhotoUploadError('This photo is missing. Reattach it or continue without a photo.', 'Photos');
        }
        throw error;
      }
      // COMMIT may have succeeded despite losing its acknowledgment. Recover our
      // own row even for requests without a submission ID before touching files.
      try {
        record = await reloadPlotDetails(fastify.prisma, pendingCommitId);
      } catch (recoveryError) {
        request.log.warn({ err: recoveryError, plotId: pendingCommitId }, 'Plot commit recovery could not complete');
      }
      if (!record) {
        // A missing row does not prove rollback: COMMIT may still be in flight.
        request.log.warn({ err: error, plotId: pendingCommitId, copied }, 'Plot commit outcome is uncertain; retaining photo objects');
        throw error;
      }
    }
    await cleanupPhotoObjects((Photos ?? []).map((filename) => `_uploads/${filename}`), request.log);
    reply.code(StatusCodes.CREATED).send(formatPlot(record));
  });
}
