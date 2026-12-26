import { allowedTransitions, archivedMessage, firstPlantedIssue } from '#lib/plot-lifecycle.js';
import { today, privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { cleanupFailedPhotoCopies, cleanupPhotoObjects } from '#lib/photos.js';
import { ValidationError } from '#lib/validation-error.js';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { editablePlotFields, plotAuthorshipSelect, plotNoteAuthorChanges, plotNotePreconditions } from '#lib/plot-editing.js';

import {
  findPlotByPublicId,
  formatPlot,
  plotFieldsFromBody,
  PlotUpdateSchema,
  PlotDetailSchema,
  reloadPlotDetails,
  syncPlotPhotos,
} from '#models/plot.js';

async function transition (tx, id, { expectedStage, stage, note, pauseReason }, createdById) {
  // NO KEY UPDATE serializes stage changes without blocking child row inserts during uploads.
  const [current] = await tx.$queryRaw`SELECT stage, "activeSince" FROM "Plot" WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  if (!current) return null;
  if (current.stage === 'archived') return { code: 'ARCHIVED', message: archivedMessage };
  if (current.stage !== expectedStage) return { message: 'The garden stage has changed. Reload the garden to see its current stage.' };
  if (!allowedTransitions(current.stage).includes(stage)) throw new ValidationError('stage', 'Unsupported garden stage change.');
  const now = new Date();
  await tx.plot.update({
    where: { id },
    data: {
      stage,
      ...(stage === 'active' && !current.activeSince && { activeSince: now }),
      stageChanges: {
        create: {
          fromStage: current.stage,
          toStage: stage,
          createdById,
          createdAt: now,
          date: new Date(today(now)),
          note: note || null,
          staffPauseReason: pauseReason,
        },
      },
    },
  });
  return reloadPlotDetails(tx, id);
}

export default async function (fastify, opts) {
  fastify.patch('/:id', {
    schema: {
      description: 'Updates garden details by UUID, Display ID (e.g., PG-0001), or legacy garden ID, or performs an admin-only guarded stage transition (expectedStage + stage, with required staff-only pauseReason when pausing or optional public note otherwise). Transitions must be saved separately from detail edits and record an immutable PlotStageChange. Archived gardens return 409 (ARCHIVED).',
      params: z.object({
        id: z.string().min(1),
      }),
      body: PlotUpdateSchema,
      response: {
        [StatusCodes.OK]: PlotDetailSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: z.object({ message: z.string(), code: z.string().optional() }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: [privateMaintenanceResponse, fastify.requireContributor],
    preHandler: async (request, reply) => {
      if (request.body.stage) return fastify.requireAdmin(request, reply);
    },
  }, async function (request, reply) {
    const existing = await findPlotByPublicId(fastify.prisma, request.params.id, {
      select: { id: true, ...plotAuthorshipSelect },
    });
    if (!existing) {
      return reply.code(StatusCodes.NOT_FOUND).send();
    }
    if (existing.stage === 'archived') return reply.code(StatusCodes.CONFLICT).send({ code: 'ARCHIVED', message: archivedMessage });
    if (request.body.stage) {
      const result = await fastify.prisma.$transaction(tx => transition(tx, existing.id, request.body, request.user.id));
      if (!result) return reply.code(StatusCodes.NOT_FOUND).send();
      if (result.message) return reply.code(StatusCodes.CONFLICT).send(result);
      return reply.code(StatusCodes.OK).send(formatPlot(result));
    }
    const { expectedValues, ...changes } = request.body;
    if (!request.user.isAdmin) {
      const editable = editablePlotFields(request.user, existing);
      if (Object.keys(changes).some((field) => !editable.includes(field))) return reply.code(StatusCodes.FORBIDDEN).send();
    }
    const data = {
      ...plotFieldsFromBody(changes, existing),
      ...plotNoteAuthorChanges(changes, request.user.id, existing),
    };
    const { Photos } = changes;
    const copied = [];
    const removed = [];
    let callbackCompleted = false;
    let record;
    try {
      record = await fastify.prisma.$transaction(async tx => {
        if (Photos !== undefined) {
          await syncPlotPhotos(tx, existing.id, Photos, {
            retainUpload: true,
            onCopyTarget: key => copied.push(key),
            onRemoveTarget: key => removed.push(key),
          });
        }
        const [current] = await tx.$queryRaw`SELECT stage FROM "Plot" WHERE id = ${existing.id}::uuid FOR NO KEY UPDATE`;
        if (!current) throw Object.assign(new Error('Not found'), { statusCode: StatusCodes.NOT_FOUND });
        if (current.stage === 'archived') throw Object.assign(new Error(archivedMessage), { statusCode: StatusCodes.CONFLICT, code: 'ARCHIVED' });
        if (changes.firstPlanted !== undefined) {
          const issue = firstPlantedIssue(current.stage, changes.firstPlanted);
          if (issue) throw new ValidationError(issue.path[0], issue.message);
        }
        if (Object.keys(data).length) {
          const { count } = await tx.plot.updateMany({
            where: {
              id: existing.id,
              AND: [plotNotePreconditions(changes, existing), plotFieldsFromBody(expectedValues)],
            },
            data,
          });
          if (!count) throw Object.assign(new Error('The garden details have changed. Reload the garden and review your changes.'), { statusCode: StatusCodes.CONFLICT });
        }
        const result = await reloadPlotDetails(tx, existing.id);
        callbackCompleted = true;
        return result;
      }, { timeout: 60000 });
    } catch (error) {
      await cleanupFailedPhotoCopies(copied, request.log, { error, callbackCompleted });
      if (error.statusCode === StatusCodes.NOT_FOUND) return reply.code(StatusCodes.NOT_FOUND).send();
      if (error.statusCode === StatusCodes.CONFLICT) return reply.code(StatusCodes.CONFLICT).send({ message: error.message, code: error.code });
      throw error;
    }
    await cleanupPhotoObjects([...new Set([...removed, ...copied.map(key => `_uploads/${key.split('/').at(-1)}`)])], request.log);
    return reply.code(StatusCodes.OK).send(formatPlot(record));
  });
}
