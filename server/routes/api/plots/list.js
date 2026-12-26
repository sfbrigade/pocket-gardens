import { canViewPlot, visiblePlotWhere } from '#lib/plot-lifecycle.js';
import { privateMaintenanceResponse } from '#lib/maintenance-policy.js';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { offsetPagination, offsetPaginationFields } from '#lib/offset-pagination.js';

import {
  buildViewportWhere,
  findPlotByPublicId,
  formatPlotSummary,
  PLOT_PHOTOS_INCLUDE,
  PlotSchema,
} from '#models/plot.js';

const VIEWPORT_KEYS = ['north', 'south', 'east', 'west'];

function filters (number) {
  return {
    ...offsetPaginationFields({ number }),
    search: z.string().trim().max(200).refine((value) => !value.includes('\0'), 'Invalid search text').optional(),
    north: number.min(-90).max(90).optional(),
    south: number.min(-90).max(90).optional(),
    east: number.min(-180).max(180).optional(),
    west: number.min(-180).max(180).optional(),
  };
}

function validateArea (data, ctx) {
  const present = VIEWPORT_KEYS.filter((key) => data[key] !== undefined);
  if (data.search && present.length > 0) {
    ctx.addIssue({ code: 'custom', message: 'Garden search covers all areas. Omit the viewport bounds.', path: ['search'] });
  }
  if (present.length > 0 && present.length < VIEWPORT_KEYS.length) {
    ctx.addIssue({
      code: 'custom',
      message: 'north, south, east, and west must all be provided together',
    });
  }
  if (data.north !== undefined && data.south !== undefined && data.north < data.south) {
    ctx.addIssue({
      code: 'custom',
      message: 'north must be >= south',
      path: ['north'],
    });
  }
}

const ListQuerySchema = z.strictObject({
  ...filters(z.coerce.number()),
  sort: z.literal('name').optional(),
}).superRefine(validateArea);

const NearbySchema = z.strictObject({
  ...filters(z.number()),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
}).superRefine(validateArea);

const NearbyPlotSchema = PlotSchema.extend({ distanceMetres: z.number().nonnegative().optional() });
const byName = [{ name: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }];

function plotFilter (params) {
  const { search, north } = params;
  if (!search) return north === undefined ? {} : buildViewportWhere(params);
  const contains = search.replace(/[\\%_]/g, '\\$&');
  const match = { contains, mode: 'insensitive' };
  return {
    OR: [
      { name: match },
      { streetAddress: match },
      { streetCityAddress: match },
      { locationDescription: match },
      { plants: { some: { plant: { OR: [{ plantName: match }, { commonName: match }, { latinName: match }] } } } },
      { neighborhoods: { some: { neighborhood: { name: match } } } },
    ],
  };
}

export default async function (fastify) {
  fastify.get('/', {
    onRequest: privateMaintenanceResponse,
    schema: {
      description: 'Returns a paginated list of Plots. Pass search to find a garden by name, address, location description, plant, neighborhood, Display ID (e.g., PG-0001), UUID, or legacy ID across all areas, or pass north, south, east, and west to browse a viewport. Use X-Next-Offset for the next page.',
      querystring: ListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(PlotSchema),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const { search, sort } = request.query;
    const { skip, take, slice } = offsetPagination(request.query);
    if (search) {
      const exact = await findPlotByPublicId(fastify.prisma, search, { include: PLOT_PHOTOS_INCLUDE, allowSearchFormat: true });
      if (canViewPlot(request.user, exact)) return reply.code(StatusCodes.OK).send(skip ? [] : [formatPlotSummary(exact)]);
    }
    const records = await fastify.prisma.plot.findMany({
      where: { AND: [visiblePlotWhere(request.user), plotFilter(request.query)] },
      include: PLOT_PHOTOS_INCLUDE,
      orderBy: search || sort === 'name' ? byName : { id: 'asc' },
      skip,
      take,
    });

    return reply.code(StatusCodes.OK).send(slice(records, reply).map(formatPlotSummary));
  });

  fastify.post('/nearby', {
    schema: {
      description: 'Returns gardens nearest first from a rounded origin, with the same search or area filters as GET /api/plots. Use X-Next-Offset for the next page.',
      body: NearbySchema,
      response: {
        [StatusCodes.OK]: z.array(NearbyPlotSchema),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
    onRequest: async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
    },
  }, async (request, reply) => {
    const origin = request.body;
    function distanceMetres ({ latitude, longitude }) {
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return;
      const radians = Math.PI / 180;
      const dLat = (latitude - origin.latitude) * radians;
      const dLng = (longitude - origin.longitude) * radians;
      const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(origin.latitude * radians) * Math.cos(latitude * radians) * Math.sin(dLng / 2) ** 2;
      return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
    }

    const { skip, take, slice } = offsetPagination(origin);
    const exact = origin.search && await findPlotByPublicId(fastify.prisma, origin.search, { include: PLOT_PHOTOS_INCLUDE, allowSearchFormat: true });
    if (canViewPlot(request.user, exact)) {
      return reply.code(StatusCodes.OK).send(skip ? [] : [{ ...formatPlotSummary(exact), distanceMetres: distanceMetres(exact) }]);
    }

    // Stable distance sorting retains the directory's name and ID order for ties.
    const matches = await fastify.prisma.plot.findMany({
      where: { AND: [visiblePlotWhere(request.user), plotFilter(origin)] },
      select: { id: true, latitude: true, longitude: true },
      orderBy: byName,
    });
    const ranked = matches.map(plot => ({ id: plot.id, distance: distanceMetres(plot) }));
    ranked.sort((a, b) => (a.distance === b.distance ? 0 : (a.distance ?? Infinity) - (b.distance ?? Infinity)));
    const page = slice(ranked.slice(skip, skip + take), reply);
    if (!page.length) return reply.code(StatusCodes.OK).send([]);
    const rows = await fastify.prisma.plot.findMany({
      where: { id: { in: page.map(row => row.id) }, ...visiblePlotWhere(request.user) },
      include: PLOT_PHOTOS_INCLUDE,
    });
    const byId = new Map(rows.map(row => [row.id, row]));
    return reply.code(StatusCodes.OK).send(page.filter(row => byId.has(row.id)).map(({ id, distance }) => ({
      ...formatPlotSummary(byId.get(id)), distanceMetres: distance,
    })));
  });
}
