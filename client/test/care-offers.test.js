import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accountSignal, clearAccountQueries } from '../src/auth-session.js';
import {
  adminCareOffersOptions,
  canGuestSeeCareOfferPrompt,
  isAuthLostError,
  isUncertainCareOfferError,
  memberCareOfferKey,
  memberCareOfferOptions,
  refreshAfterCareOfferReview,
} from '../src/care-offers.js';
import { plotQueryOptions } from '../src/plots.js';
import { createQueryClient } from '../src/query-client.js';

const PLOT_ID = '11111111-1111-4111-8111-111111111111';
const DISPLAY_ID = 'PG-0001';
const OFFER_ID = '22222222-2222-4222-8222-222222222222';

test('canGuestSeeCareOfferPrompt allows active lifecycle stages and hides archived or unrecorded stages', () => {
  for (const stage of ['potential', 'preparing', 'active', 'paused']) {
    assert.equal(canGuestSeeCareOfferPrompt({ stage }), true, stage);
  }
  for (const stage of ['archived', null, undefined]) {
    assert.equal(canGuestSeeCareOfferPrompt({ stage }), false, String(stage));
  }
});

test('care-offer queries are account-scoped and purged by clearAccountQueries on account changes', () => {
  const client = createQueryClient();
  const memberKey = memberCareOfferOptions(PLOT_ID, 'member-1').queryKey;
  const adminKey = adminCareOffersOptions('admin-1', { plotId: PLOT_ID, page: 1 }).queryKey;
  assert.notDeepEqual(memberKey, memberCareOfferOptions(PLOT_ID, 'member-2').queryKey);
  assert.notDeepEqual(adminKey, adminCareOffersOptions('admin-2', { plotId: PLOT_ID }).queryKey);
  for (const options of [memberCareOfferOptions(PLOT_ID, 'member-1'), adminCareOffersOptions('admin-1', { plotId: PLOT_ID })]) {
    client.getQueryCache().build(client, options).setData({ private: true });
  }
  assert.ok(client.getQueryData(memberKey));
  assert.ok(client.getQueryData(adminKey));
  clearAccountQueries(client);
  assert.equal(client.getQueryData(memberKey), undefined);
  assert.equal(client.getQueryData(adminKey), undefined);
});

test('refreshAfterCareOfferReview invalidates UUID and Display ID plot caches, people, and offer queries', async () => {
  const client = createQueryClient();
  const uuidPlotKey = plotQueryOptions(PLOT_ID, 'admin-1').queryKey;
  const displayPlotKey = plotQueryOptions(DISPLAY_ID.toLowerCase(), 'admin-1').queryKey;
  const memberKey = memberCareOfferKey(PLOT_ID, 'admin-1');
  const queueKey = adminCareOffersOptions('admin-1').queryKey;
  const peopleKey = ['people', 1, ''];

  client.setQueryData(uuidPlotKey, { id: PLOT_ID, displayId: DISPLAY_ID, assignedVolunteers: [] });
  client.setQueryData(displayPlotKey, { id: PLOT_ID, displayId: DISPLAY_ID, assignedVolunteers: [] });
  client.setQueryData(memberKey, { plotId: PLOT_ID, isAssignedCarer: false, canOffer: false, offer: { id: OFFER_ID, status: 'pending' } });
  client.setQueryData(queueKey, { offers: [{ id: OFFER_ID }], hasMore: false });
  client.setQueryData(peopleKey, { people: [], lastPage: 1 });

  const otherQueue = adminCareOffersOptions('admin-2').queryKey;
  client.setQueryData(otherQueue, { offers: [] });
  await refreshAfterCareOfferReview(client, 'admin-1', { id: PLOT_ID, displayId: DISPLAY_ID }, 'confirmed', accountSignal(client));
  assert.equal(client.getQueryState(otherQueue).isInvalidated, false);

  for (const key of [uuidPlotKey, displayPlotKey, memberKey, queueKey, peopleKey]) {
    assert.equal(client.getQueryState(key).isInvalidated, true, JSON.stringify(key));
  }
});

test('error classification distinguishes auth-loss and uncertain network/server errors', () => {
  assert.equal(isAuthLostError({ status: 401 }), true);
  assert.equal(isAuthLostError({ status: 403 }), true);
  assert.equal(isAuthLostError({ status: 409 }), false);

  assert.equal(isUncertainCareOfferError({ code: 'NETWORK_ERROR' }), true);
  assert.equal(isUncertainCareOfferError({ status: 503 }), true);
  assert.equal(isUncertainCareOfferError({ status: 409 }), false);
  assert.equal(isUncertainCareOfferError({ name: 'AbortError' }), false);
});
