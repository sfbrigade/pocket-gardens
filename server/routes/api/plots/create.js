import { canViewPlot } from '#lib/plot-lifecycle.js';
import { ValidationError } from '#lib/validation-error.js';
import { StatusCodes } from 'http-status-codes';
import { createPlotPlants } from '#models/plot-plant.js';
import { createPlotCarers } from '#models/plot-carer.js';
import { z } from 'zod';
import { submissionFingerprint, findSubmission } from '#lib/plot-submission.js';
import { plotNoteAuthorChanges } from '#lib/plot-editing.js';
import { formatDisplayId } from '#lib/plot-display-id.js';
import { cleanupPhotoObjects } from '#lib/photos.js';

import {
  formatPlot,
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
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Saved submission unavailable' },
        [StatusCodes.CONFLICT]: z.strictObject({ message: z.string(), plotId: z.uuid() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      if (!allowsAnonymousPlotCreation()) return fastify.requireContributor(request, reply);
    },
    preHandler: async (request, reply) => {
      if (request.body.carerUserIds?.length || request.body.staffPermissionNotes !== undefined) {
        return fastify.requireAdmin(request, reply);
      }
    },
  }, async function (request, reply) {
    const fields = plotFieldsFromBody(request.body);
    const createdById = request.user?.canContribute ? request.user.id : null;
    fields.mapCoordinates = `${fields.latitude}, ${fields.longitude}`;
    const { Photos, submissionId } = request.body;
    const fingerprint = submissionFingerprint(request.body, fields);
    const replay = (existing) => {
      if (!canViewPlot(request.user, existing)) return reply.code(StatusCodes.NOT_FOUND).send();
      return existing.submissionFingerprint === fingerprint
        ? reply.code(StatusCodes.OK).send(formatPlot(existing))
        : reply.code(StatusCodes.CONFLICT).send({ message: 'This draft has already been saved with different values.', plotId: existing.id });
    };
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
            name: fields.name || null,
            activeSince: fields.stage === 'active' ? new Date() : null,
            createdById,
            ...plotNoteAuthorChanges(fields, createdById),
            submissionId,
            submissionFingerprint: submissionId ? fingerprint : undefined,
          },
        });
        if (!created.name && created.streetAddress) {
          const name = `${created.streetAddress} · ${formatDisplayId(created.displayNumber)}`;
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
        // A callback failure prevents COMMIT, leaving no saved plot that could reference these copies.
        await cleanupPhotoObjects(copied, request.log);
        if (error.code === 'P2002' && submissionId) {
          const winner = await findSubmission(fastify.prisma, submissionId);
          if (winner) return replay(winner);
        }
        if (['NoSuchKey', 'NotFound'].includes(error.name)) {
          // A concurrent save can remove the staged upload before this attempt copies it.
          const winner = await findSubmission(fastify.prisma, submissionId);
          if (winner) return replay(winner);
          throw new ValidationError('Photos', 'This photo is missing. Reattach it or continue without a photo.');
        }
        throw error;
      }
      // A lost COMMIT acknowledgment can leave a saved plot even without a submission ID.
      try {
        record = await reloadPlotDetails(fastify.prisma, pendingCommitId);
      } catch (recoveryError) {
        request.log.warn({ err: recoveryError, plotId: pendingCommitId }, 'Plot commit recovery could not complete');
      }
      if (!record) {
        // COMMIT may still be in flight, so deleting the copies could break the saved plot's photos.
        request.log.warn({ err: error, plotId: pendingCommitId, copied }, 'Plot commit outcome is uncertain; retaining photo objects');
        throw error;
      }
    }
    await cleanupPhotoObjects((Photos ?? []).map((filename) => `_uploads/${filename}`), request.log);
    return reply.code(StatusCodes.CREATED).send(formatPlot(record));
  });
}
