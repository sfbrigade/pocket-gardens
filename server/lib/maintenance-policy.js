import { ValidationError } from '#lib/validation-error.js';

export const activities = ['Watered', 'Weeded', 'Planted', 'Mulched', 'Cleared litter', 'Just had a look', 'Something else'];
export const observations = ['Nothing stood out', 'Plants look dry', 'Gaps, or plants missing', 'Weeds taking over', 'Litter or dog waste', 'Something broken', 'Something else'];

export function canViewSensitivePhotos (user) {
  return !!(user?.isActive && user.isAdmin);
}

export function visiblePhotoVisits (user) {
  if (canViewSensitivePhotos(user)) return { deletedAt: null };
  return {
    deletedAt: null,
    NOT: { observations: { hasSome: ['Plants taken or damaged by someone', 'Vandalism'] } },
  };
}

const maintenanceDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function today () {
  // Visit validation compares ISO dates lexically, even if ICU falls back to a different locale.
  const parts = maintenanceDateFormatter.formatToParts(new Date());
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
  return allowsAnonymousMaintenance(env) || !!(user?.isActive && user?.isAdmin);
}

// Development can bypass the manager hook, but only active admins receive attribution.
export function maintenanceActorId (user) {
  return user?.isActive && user.isAdmin ? user.id : null;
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

export function validateNewVisit (plot, body) {
  if (!['potential', 'preparing', 'active', 'paused'].includes(plot.stage)) {
    throw new ValidationError('plotId', 'This garden is not accepting new updates.');
  }
  if (plot.stage === 'paused' && (body.activity?.length || body.plants?.length)) {
    throw new ValidationError('activity', 'Paused gardens accept observations, notes, and photos only.');
  }
}
