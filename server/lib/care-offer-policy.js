import { ValidationError } from '#lib/validation-error.js';

export const CARE_OFFER_STATUSES = ['pending', 'withdrawn', 'confirmed', 'declined'];
export const CARE_OFFER_ELIGIBLE_STAGES = ['potential', 'preparing', 'active', 'paused'];

export function isPlotEligibleForCareOffer (plot) {
  return Boolean(plot && CARE_OFFER_ELIGIBLE_STAGES.includes(plot.stage));
}

export function isMemberActiveForCareOffer (member) {
  return Boolean(member && member.emailVerified && !member.banned);
}

export function canSubmitCareOffer (plot, { isAssignedCarer = false, latestOffer = null } = {}) {
  return isPlotEligibleForCareOffer(plot) && !isAssignedCarer && latestOffer?.status !== 'pending';
}

export function confirmationBlockReason (plot, member) {
  if (plot?.stage === 'archived') {
    return 'Archived gardens cannot accept new carer assignments. Decline this offer instead.';
  }
  if (!isPlotEligibleForCareOffer(plot)) {
    return 'This garden is not accepting carer assignments. Decline this offer instead.';
  }
  if (!isMemberActiveForCareOffer(member)) {
    return 'This account is no longer active and cannot be assigned as a carer. Decline this offer instead.';
  }
  return null;
}

export function validateCareOfferCreation (plot) {
  if (plot?.stage === 'archived') {
    throw new ValidationError('plotId', 'Archived gardens are read-only and are not accepting care offers.');
  }
  if (!isPlotEligibleForCareOffer(plot)) {
    throw new ValidationError('plotId', 'This garden is not accepting care offers.');
  }
}

export function validateCareOfferConfirmation (plot, member) {
  const reason = confirmationBlockReason(plot, member);
  if (!reason) return;
  const field = !isPlotEligibleForCareOffer(plot) ? 'plotId' : 'userId';
  throw new ValidationError(field, reason);
}

export async function privateCareOfferResponse (request, reply) {
  reply.header('Cache-Control', 'private, no-store');
}
