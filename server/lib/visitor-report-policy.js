import { OBSERVATION_ELIGIBLE_STAGES } from '#lib/maintenance-policy.js';
import { canViewPlot } from '#lib/plot-lifecycle.js';
import { ValidationError } from '#lib/validation-error.js';

export function canAccessVisitorReportPlot (viewer, plot) {
  return canViewPlot(viewer, plot);
}

export function validateVisitorReportStage (plot) {
  if (plot?.stage === 'archived') {
    throw new ValidationError('plotId', 'Archived gardens are read-only and are not accepting new observations.');
  }
  if (!OBSERVATION_ELIGIBLE_STAGES.includes(plot?.stage)) {
    throw new ValidationError('plotId', 'This garden is not accepting new observations.');
  }
}

export async function privateVisitorReportResponse (request, reply) {
  reply.header('Cache-Control', 'private, no-store');
}
