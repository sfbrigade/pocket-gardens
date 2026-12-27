import { archivedMessage, canViewPlot, visiblePlotWhere } from '#lib/plot-lifecycle.js';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { maintenanceDetailsWhere, today, privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { formatPlantPhotos, PLANT_PHOTOS_INCLUDE } from '#models/plant.js';
import { findPlotByPublicId, formatPlot, PlotDetailSchema, reloadPlotDetails } from '#models/plot.js';
import { applyPlotPlantsChanges, formatPlantGarden, PlotPlantDetailSchema, PlotPlantsPatchSchema } from '#models/plot-plant.js';

const gardenSelect = { id: true, displayNumber: true, name: true, streetAddress: true, streetCityAddress: true, stage: true };

export default async function (fastify) {
  fastify.patch('/:id/plants', {
    onRequest: [privateMaintenanceResponse, fastify.requireAdmin],
    schema: {
      description: 'Corrects a garden’s current or planned plant inventory without changing visit history.',
      params: z.object({ id: z.string().min(1) }),
      body: PlotPlantsPatchSchema,
      response: {
        [StatusCodes.OK]: PlotDetailSchema,
        ...fastify.authResponses,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.CONFLICT]: z.strictObject({
          message: z.string(),
          code: z.enum(['ARCHIVED', 'CONFLICT']),
        }),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const existing = await findPlotByPublicId(fastify.prisma, request.params.id, { select: { id: true } });
    if (!existing) return reply.code(StatusCodes.NOT_FOUND).send();

    const result = await fastify.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw`
        SELECT "id", "stage" FROM "Plot" WHERE id = ${existing.id}::uuid FOR NO KEY UPDATE
      `;
      if (!locked) return { status: 'not_found' };
      if (locked.stage === 'archived') return { status: 'archived' };

      const applied = await applyPlotPlantsChanges(tx, locked, request.body);
      if (applied.conflict) return { status: 'conflict' };

      return { status: 'ok', plot: await reloadPlotDetails(tx, locked.id) };
    });

    if (result.status === 'not_found') return reply.code(StatusCodes.NOT_FOUND).send();
    if (result.status === 'archived') {
      return reply.code(StatusCodes.CONFLICT).send({ code: 'ARCHIVED', message: archivedMessage });
    }
    if (result.status === 'conflict') {
      return reply.code(StatusCodes.CONFLICT).send({
        code: 'CONFLICT',
        message: 'The plant inventory changed while you were editing. Reload to review the latest inventory.',
      });
    }
    return reply.code(StatusCodes.OK).send(formatPlot(result.plot));
  });

  fastify.get('/:id/plants/:plantId', {
    onRequest: privateMaintenanceResponse,
    schema: {
      description: 'Returns a garden planting, its library reference and other gardens recording this plant.',
      params: z.object({ id: z.string().min(1), plantId: z.uuid() }),
      response: {
        [StatusCodes.OK]: PlotPlantDetailSchema,
        [StatusCodes.NOT_FOUND]: { description: 'Not found' },
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async (request, reply) => {
    const { id, plantId } = request.params;
    const day = today();
    const plot = await findPlotByPublicId(fastify.prisma, id, {
      select: {
        ...gardenSelect,
        gardenCareNote: true,
        plants: {
          where: { plantId },
          select: {
            plantId: true,
            state: true,
            quantity: true,
            notes: true,
            plant: {
              select: {
                id: true,
                plantName: true,
                commonName: true,
                latinName: true,
                characteristics: true,
                careInstructions: true,
                ...PLANT_PHOTOS_INCLUDE,
              },
            },
          },
        },
        // Always pass null (anonymous) so this public endpoint never leaks staff-only maintenance records.
        maintenanceRecords: {
          where: {
            ...maintenanceDetailsWhere(null),
            activity: { has: 'Planted' },
            plants: { some: { plantId } },
            date: { lte: new Date(`${day}T23:59:59.999Z`) },
          },
          orderBy: { date: 'desc' },
          take: 1,
          select: { date: true },
        },
      },
    });
    if (!canViewPlot(request.user, plot) || !plot.plants.length) return reply.code(StatusCodes.NOT_FOUND).send();

    const others = await fastify.prisma.plotPlant.findMany({
      where: {
        plantId,
        plotId: { not: plot.id },
        state: 'current',
        OR: [{ quantity: null }, { quantity: { gt: 0 } }],
        plot: visiblePlotWhere(null),
      },
      orderBy: [{ plot: { name: { sort: 'asc', nulls: 'last' } } }, { plotId: 'asc' }],
      select: { plot: { select: gardenSelect } },
    });
    const { plant: { photos, ...plant }, ...planting } = plot.plants[0];
    return reply.code(StatusCodes.OK).send({
      today: day,
      garden: { ...formatPlantGarden(plot), gardenCareNote: plot.gardenCareNote },
      planting,
      plant: { ...plant, photo: formatPlantPhotos(photos)[0] ?? null },
      lastRecordedPlantingDate: plot.maintenanceRecords[0]?.date.toISOString().slice(0, 10) ?? null,
      otherGardens: others.map(({ plot }) => formatPlantGarden(plot)),
    });
  });
}
