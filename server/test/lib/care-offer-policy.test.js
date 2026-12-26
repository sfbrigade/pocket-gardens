import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CARE_OFFER_ELIGIBLE_STAGES,
  canSubmitCareOffer,
  confirmationBlockReason,
  isMemberActiveForCareOffer,
  isPlotEligibleForCareOffer,
  validateCareOfferConfirmation,
  validateCareOfferCreation,
} from '#lib/care-offer-policy.js';

test('garden stage eligibility allows active lifecycle stages and blocks archived and unrecorded stages', () => {
  for (const stage of CARE_OFFER_ELIGIBLE_STAGES) {
    assert.equal(isPlotEligibleForCareOffer({ stage }), true, stage);
    assert.doesNotThrow(() => validateCareOfferCreation({ stage }));
  }

  for (const stage of ['archived', null, undefined, 'unknown']) {
    assert.equal(isPlotEligibleForCareOffer({ stage }), false, String(stage));
    assert.throws(() => validateCareOfferCreation({ stage }), { name: 'ValidationError', path: 'plotId' });
  }
});

test('canSubmitCareOffer enforces stage eligibility, current assignment, and pending offer uniqueness', () => {
  assert.equal(canSubmitCareOffer({ stage: 'active' }, { isAssignedCarer: false, latestOffer: null }), true);
  assert.equal(canSubmitCareOffer({ stage: 'paused' }, { isAssignedCarer: false, latestOffer: { status: 'declined' } }), true);
  assert.equal(canSubmitCareOffer({ stage: 'potential' }, { isAssignedCarer: false, latestOffer: { status: 'withdrawn' } }), true);
  assert.equal(canSubmitCareOffer({ stage: 'preparing' }, { isAssignedCarer: false, latestOffer: { status: 'confirmed' } }), true);

  assert.equal(canSubmitCareOffer({ stage: 'active' }, { isAssignedCarer: true, latestOffer: null }), false);
  assert.equal(canSubmitCareOffer({ stage: 'active' }, { isAssignedCarer: false, latestOffer: { status: 'pending' } }), false);
  assert.equal(canSubmitCareOffer({ stage: 'archived' }, { isAssignedCarer: false, latestOffer: null }), false);
  assert.equal(canSubmitCareOffer({ stage: null }, { isAssignedCarer: false, latestOffer: null }), false);
});

test('confirmation validation checks both garden stage and member account status', () => {
  const activeUser = { emailVerified: true, banned: false };
  assert.equal(isMemberActiveForCareOffer(activeUser), true);
  assert.equal(confirmationBlockReason({ stage: 'active' }, activeUser), null);
  assert.doesNotThrow(() => validateCareOfferConfirmation({ stage: 'paused' }, activeUser));

  assert.match(confirmationBlockReason({ stage: 'archived' }, activeUser), /Archived gardens/);
  assert.throws(() => validateCareOfferConfirmation({ stage: 'archived' }, activeUser), {
    name: 'ValidationError',
    path: 'plotId',
  });
  assert.throws(() => validateCareOfferConfirmation({ stage: null }, activeUser), {
    name: 'ValidationError',
    path: 'plotId',
  });

  for (const inactive of [
    { emailVerified: true, banned: true },
    { emailVerified: false, banned: false },
    null,
  ]) {
    assert.equal(isMemberActiveForCareOffer(inactive), false);
    assert.match(confirmationBlockReason({ stage: 'active' }, inactive), /no longer active/);
    assert.throws(() => validateCareOfferConfirmation({ stage: 'active' }, inactive), {
      name: 'ValidationError',
      path: 'userId',
    });
  }
});
