import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import {
  buildViewportWhere,
  findPlotByPublicId,
  formatPlotSummary,
  PLOT_PHOTOS_INCLUDE,
  PlotSchema,
} from '#models/plot.js';

const DEFAULT_PAGE_SIZE = 25;
const VIEWPORT_KEYS = ['north', 'south', 'east', 'west'];

const ListQuerySchema = z.strictObject({
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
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

function hasViewport (query) {
  return VIEWPORT_KEYS.every((key) => query[key] !== undefined);
}

async function searchWhere (prisma, search) {
  const exact = await findPlotByPublicId(prisma, search, { select: { id: true } });
  if (exact) return { id: exact.id };

  const contains = search.replace(/[\\%_]/g, '\\$&');
  return {
    OR: ['name', 'streetAddress', 'streetCityAddress'].map((field) => ({
      [field]: { contains, mode: 'insensitive' },
    })),
  };
}

export default async function (fastify, opts) {
  fastify.get('/', {
    schema: {
      description: 'Returns a paginated list of Plots. Pass search to find a garden by name, address, or ID across all areas, or pass north, south, east, and west to browse a viewport. Use X-Next-Offset for the next page.',
      querystring: ListQuerySchema,
      response: {
        [StatusCodes.OK]: z.array(PlotSchema),
        [StatusCodes.UNPROCESSABLE_ENTITY]: fastify.ValidationErrorSchema,
      },
    },
  }, async function (request, reply) {
    const { search, sort, pageSize = DEFAULT_PAGE_SIZE, offset: skip = 0 } = request.query;
    const where = search
      ? await searchWhere(fastify.prisma, search)
      : hasViewport(request.query) ? buildViewportWhere(request.query) : {};
    const orderBy = search || sort === 'name'
      ? [{ name: { sort: 'asc', nulls: 'last' } }, { airtableId: 'asc' }]
      : { airtableId: 'asc' };

    const records = await fastify.prisma.plot.findMany({
      where,
      include: PLOT_PHOTOS_INCLUDE,
      orderBy,
      skip,
      take: pageSize + 1,
    });

    const hasMore = records.length > pageSize;
    const page = hasMore ? records.slice(0, pageSize) : records;
    if (hasMore) {
      reply.header('X-Next-Offset', String(skip + pageSize));
    }
    reply.send(page.map(formatPlotSummary));
  });
}
