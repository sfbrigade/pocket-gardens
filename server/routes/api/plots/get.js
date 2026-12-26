import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { findPlotByPublicId, formatPlot, PlotDetailSchema, PlotEditorSchema, PlotStageSchema } from '#models/plot.js';
import { allowedTransitions, archivedMessage, canViewPlot } from '#lib/plot-lifecycle.js';
import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { findPlotPhotoVisits, PlotPhotosResponseSchema } from '#models/maintenance-record.js';
import { editablePlotFields, plotAuthorshipSelect } from '#lib/plot-editing.js';
import { findSubmission } from '#lib/plot-submission.js';

const params = z.object({ id: z.string().min(1) });

export default async function (fastify, opts) {
  fastify.get('/submissions/:submissionId', {
    schema: {
      description: 'Returns a previously saved plot to the submitting account.',
      params: z.object({ submissionId: z.uuid() }),
      response: {
        [StatusCodes.OK]: PlotDetailSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
      },
    },
    onRequest: fastify.requireContributor,
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const record = await findSubmission(fastify.prisma, request.params.submissionId);
    if (!canViewPlot(request.user, record) || record.createdById !== request.user.id) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.send(formatPlot(record));
  });

  fastify.get('/:id', {
    onRequest: privateMaintenanceResponse,
    schema: {
      description: 'Returns a Plot by its UUID, Display ID (e.g., PG-0001), or legacy garden ID. Archived plots require an active signed-in account and return 404 otherwise.',
      params,
      response: {
        [StatusCodes.OK]: PlotDetailSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
      },
    },
  }, async function (request, reply) {
    const record = await findPlotByPublicId(fastify.prisma, request.params.id);
    if (!canViewPlot(request.user, record)) {
      return reply.code(StatusCodes.NOT_FOUND).send();
    }
    return reply.send(formatPlot(record));
  });

  fastify.get('/:id/stage', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Returns the current stage, allowed lifecycle destinations, and current staff-only pause reason (when paused) for active administrators.',
      params,
      response: {
        [StatusCodes.OK]: z.strictObject({
          stage: PlotStageSchema.nullable(),
          allowedTransitions: z.array(PlotStageSchema),
          pauseReason: z.string().nullable(),
        }),
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
      },
    },
  }, async (request, reply) => {
    const plot = await findPlotByPublicId(fastify.prisma, request.params.id, {
      select: {
        stage: true,
        stageChanges: {
          where: { toStage: 'paused' },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: 1,
          select: { staffPauseReason: true },
        },
      },
    });
    if (!canViewPlot(request.user, plot)) return reply.code(StatusCodes.NOT_FOUND).send();
    return reply.code(StatusCodes.OK).send({
      stage: plot.stage,
      allowedTransitions: allowedTransitions(plot.stage),
      pauseReason: plot.stage === 'paused' ? plot.stageChanges[0]?.staffPauseReason ?? null : null,
    });
  });

  fastify.get('/:id/photos', {
    onRequest: privateMaintenanceResponse,
    schema: {
      description: 'Returns visible visit photos in garden history order. Reference photos are included in the plot details.',
      params,
      response: {
        [StatusCodes.OK]: PlotPhotosResponseSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
      },
    },
  }, async function (request, reply) {
    const plot = await findPlotByPublicId(fastify.prisma, request.params.id, { select: { id: true, stage: true } });
    if (!canViewPlot(request.user, plot)) return reply.code(StatusCodes.NOT_FOUND).send();
    const visits = await findPlotPhotoVisits(fastify.prisma, plot.id, request.user);
    return reply.code(StatusCodes.OK).send({ visits });
  });

  fastify.get('/:id/edit-access', {
    schema: {
      description: 'Checks whether the signed-in account can edit a plot or its notes.',
      params,
      response: {
        [StatusCodes.OK]: z.object({ canEdit: z.boolean(), canEditCareNote: z.boolean() }),
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
      },
    },
    onRequest: fastify.requireContributor,
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const record = await findPlotByPublicId(fastify.prisma, request.params.id, { select: plotAuthorshipSelect });
    if (!record) return reply.code(StatusCodes.NOT_FOUND).send();
    const fields = editablePlotFields(request.user, record);
    return { canEdit: fields.length > 0, canEditCareNote: fields.includes('gardenCareNote') };
  });

  fastify.get('/:id/edit', {
    schema: {
      description: 'Returns plot details and the fields this account can edit.',
      params,
      response: {
        [StatusCodes.OK]: PlotEditorSchema,
        [StatusCodes.CONFLICT]: z.object({ message: z.string(), code: z.string() }),
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
      },
    },
    onRequest: fastify.requireContributor,
  }, async function (request, reply) {
    reply.header('Cache-Control', 'private, no-store');
    const record = await findPlotByPublicId(fastify.prisma, request.params.id);
    if (!record) return reply.code(StatusCodes.NOT_FOUND).send();
    if (record.stage === 'archived') return reply.code(StatusCodes.CONFLICT).send({ code: 'ARCHIVED', message: archivedMessage });
    const editableFields = editablePlotFields(request.user, record);
    if (!editableFields.length) return reply.code(StatusCodes.FORBIDDEN).send();
    return reply.send({
      ...formatPlot(record),
      editableFields,
      ...(request.user.isAdmin && { staffPermissionNotes: record.staffPermissionNotes }),
    });
  });
}
