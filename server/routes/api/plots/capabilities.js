import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';

import { allowsAnonymousPlotCreation } from '#models/plot.js';

export default async function (fastify) {
  fastify.get('/capabilities', {
    schema: {
      description: 'Returns plot creation capabilities for the current session.',
      response: { [StatusCodes.OK]: z.strictObject({ canCreatePlot: z.boolean(), canAssignCarers: z.boolean() }) },
    },
  }, async (request) => ({
    canCreatePlot: allowsAnonymousPlotCreation() || !!request.user?.canContribute,
    canAssignCarers: !!(request.user?.isActive && request.user?.isAdmin),
  }));
}
