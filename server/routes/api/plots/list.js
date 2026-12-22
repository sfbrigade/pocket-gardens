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

const ListQuerySchema = z.strictObject({
  ...offsetPaginationFields(),
  search: z.string().trim().max(200).refine((value) => !value.includes('\0'), 'Invalid search text').optional(),
  sort: z.literal('name').optional(),
  north: z.coerce.number().min(-90).max(90).optional(),
  south: z.coerce.number().min(-90).max(90).optional(),
  east: z.coerce.number().min(-180).max(180).optional(),
  west: z.coerce.number().min(-180).max(180).optional(),
}).superRefine((data, ctx) => {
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
});

function searchWhere (search) {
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
    schema: {
      description: 'Returns a paginated list of Plots. Pass search to find a garden by name, address, location description, plant, neighborhood, or ID across all areas, or pass north, south, east, and west to browse a viewport. Use X-Next-Offset for the next page.',
      querystring: ListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(PlotSchema),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const { search, sort, north } = request.query;
    const { skip, take, slice } = offsetPagination(request.query);
    if (search) {
      const exact = await findPlotByPublicId(fastify.prisma, search, { include: PLOT_PHOTOS_INCLUDE });
      if (exact) return reply.send(skip ? [] : [formatPlotSummary(exact)]);
    }
    const where = search ? searchWhere(search) : north === undefined ? {} : buildViewportWhere(request.query);
    const orderBy = search || sort === 'name'
      ? [{ name: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }]
      : { id: 'asc' };

    const records = await fastify.prisma.plot.findMany({
      where,
      include: PLOT_PHOTOS_INCLUDE,
      orderBy,
      skip,
      take,
    });

    return reply.send(slice(records, reply).map(formatPlotSummary));
  });
}
