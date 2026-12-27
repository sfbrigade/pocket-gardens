import { ValidationError } from '#lib/validation-error.js';

export function isPlotEligibleForCareOffer (plot) {
  return ['potential', 'preparing', 'active', 'paused'].includes(plot?.stage);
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
  if (!member?.emailVerified || member.banned) {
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
  const field = isPlotEligibleForCareOffer(plot) ? 'userId' : 'plotId';
  throw new ValidationError(field, reason);
}
