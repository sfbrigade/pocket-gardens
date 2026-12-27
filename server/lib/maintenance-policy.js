import { ValidationError } from '#lib/validation-error.js';

export const activities = ['Watered', 'Weeded', 'Planted', 'Mulched', 'Cleared litter', 'Just had a look', 'Something else'];
const sensitiveSummaries = new Map([
  ['Plants taken or damaged by someone', 'Plants lost here. Replanting needed.'],
  ['Vandalism', 'Garden damage reported. Attention needed.'],
]);
export const sensitiveObservations = [...sensitiveSummaries.keys()];
export const observations = ['Nothing stood out', 'Plants look dry', 'Gaps, or plants missing', 'Weeds taking over', 'Litter or dog waste', 'Something broken', ...sensitiveObservations, 'Something else'];

// History can show a neutral summary, but a photo or volunteer lookup would reveal the association.
const PUBLIC_MAINTENANCE_WHERE = {
  deletedAt: null,
  NOT: { observations: { hasSome: sensitiveObservations } },
};

export function maintenanceDetailsWhere (viewer) {
  return canViewSensitiveMaintenance(viewer) ? { deletedAt: null } : PUBLIC_MAINTENANCE_WHERE;
}

export function hasSensitiveObservation (choices = []) {
  return choices.some(choice => sensitiveSummaries.has(choice));
}

export function sensitivePublicSummary (choices) {
  for (const [choice, summary] of sensitiveSummaries) {
    if (choices.includes(choice)) return summary;
  }
  return null;
}

export function canViewSensitiveMaintenance (user) {
  return Boolean(user?.isActive && user.isAdmin);
}

const maintenanceDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function today (now = new Date()) {
  // Visit validation compares ISO dates lexically, even if ICU falls back to a different locale.
  const parts = maintenanceDateFormatter.formatToParts(now);
  const { year, month, day } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${year}-${month}-${day}`;
}

export function allowsAnonymousMaintenance (env = process.env) {
  return env.NODE_ENV === 'development' && env.ALLOW_ANONYMOUS_MAINTENANCE_WRITES === 'true';
}

export function canCreateMaintenance (user, env = process.env) {
  return allowsAnonymousMaintenance(env) || !!user?.canContribute;
}

export function canManageMaintenance (user, env = process.env) {
  return allowsAnonymousMaintenance(env) || canViewSensitiveMaintenance(user);
}

// Development can bypass the manager hook, but only active admins receive attribution.
export function maintenanceActorId (user) {
  return canViewSensitiveMaintenance(user) ? user.id : null;
}

export async function privateMaintenanceResponse (request, reply) {
  reply.header('Cache-Control', 'private, no-store');
}

export function requireMaintenanceCreator (fastify) {
  return async (request, reply) => {
    if (!allowsAnonymousMaintenance()) return fastify.requireContributor(request, reply);
  };
}

export function requireMaintenanceManager (fastify) {
  return async (request, reply) => {
    if (!allowsAnonymousMaintenance()) return fastify.requireAdmin(request, reply);
  };
}

export function validateVisitGarden (plot) {
  if (plot?.stage === 'archived') throw new ValidationError('plotId', 'Archived gardens are read-only. Updates cannot be added, edited or deleted.');
}

export async function lockVisitGarden (tx, plotId) {
  if (!plotId) return;
  const [plot] = await tx.$queryRaw`SELECT stage FROM "Plot" WHERE id = ${plotId}::uuid FOR SHARE`;
  validateVisitGarden(plot);
}

export const OBSERVATION_ELIGIBLE_STAGES = ['potential', 'preparing', 'active', 'paused'];

export function validateNewVisit (plot, body) {
  validateVisitGarden(plot);
  if (!OBSERVATION_ELIGIBLE_STAGES.includes(plot.stage)) {
    throw new ValidationError('plotId', 'This garden is not accepting new updates.');
  }
  if (plot.stage === 'paused' && (body.activity?.length || body.plants?.length)) {
    throw new ValidationError('activity', 'Paused gardens accept observations, notes, and photos only.');
  }
}
