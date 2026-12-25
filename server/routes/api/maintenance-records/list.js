import { visibleMaintenancePlotWhere } from '#lib/plot-lifecycle.js';
import { findPlotByPublicId } from '#models/plot.js';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { maintenanceDetailsWhere, privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { offsetPagination } from '#lib/offset-pagination.js';

import {
  formatMaintenanceRecord,
  maintenanceHistoryOrder,
  maintenanceRecordSelect,
  MaintenanceRecordListQuerySchema,
  MaintenanceRecordSchema,
} from '#models/maintenance-record.js';

function asDate (value) {
  return new Date(`${value}T00:00:00.000Z`);
}

export default async function (fastify, opts) {
  fastify.get('/', {
    onRequest: privateMaintenanceResponse,
    schema: {
      description: 'Returns a filtered, paginated list of maintenance records. Use X-Next-Offset for the next page.',
      querystring: MaintenanceRecordListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(MaintenanceRecordSchema),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const { plotId, volunteerId, from, to } = request.query;
    const { skip, take, slice } = offsetPagination(request.query);
    const plot = plotId ? await findPlotByPublicId(fastify.prisma, plotId, { select: { id: true } }) : null;
    if (plotId && !plot) return reply.code(StatusCodes.OK).send([]);
    const where = {
      deletedAt: null,
      ...visibleMaintenancePlotWhere(request.user),
      ...(plotId && { plotId: plot.id }),
      ...(volunteerId && { volunteerId, ...maintenanceDetailsWhere(request.user) }),
      ...((from || to) && {
        date: {
          ...(from && { gte: asDate(from) }),
          ...(to && { lt: new Date(asDate(to).getTime() + 86_400_000) }),
        },
      }),
    };
    const records = await fastify.prisma.maintenanceRecord.findMany({
      where,
      select: maintenanceRecordSelect(request.user),
      orderBy: maintenanceHistoryOrder,
      skip,
      take,
    });
    return reply.code(StatusCodes.OK).send(slice(records, reply).map(record => formatMaintenanceRecord(record, request.user)));
  });
}
