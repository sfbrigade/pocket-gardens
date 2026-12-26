import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accountSignal, clearAccountQueries } from '../src/auth-session.js';
import {
  adminCareOfferKey,
  adminCareOffersKey,
  adminCareOffersOptions,
  canGuestSeeCareOfferPrompt,
  clearAdminCareOfferCache,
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
  const singleKey = adminCareOfferKey('admin-1', OFFER_ID);
  const publicKey = ['public-probe'];

  client.setQueryData(memberKey, { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null });
  client.setQueryData(adminKey, { offers: [{ id: OFFER_ID }], hasMore: false });
  client.setQueryData(singleKey, { id: OFFER_ID, status: 'pending' });
  client.setQueryData(publicKey, { ok: true });
  client.getQueryCache().find({ queryKey: publicKey }).options.meta = { public: true };

  const signal = accountSignal(client);
  assert.equal(signal.aborted, false);

  clearAccountQueries(client);

  assert.equal(signal.aborted, true);
  assert.equal(client.getQueryData(memberKey), undefined);
  assert.equal(client.getQueryData(adminKey), undefined);
  assert.equal(client.getQueryData(singleKey), undefined);
  assert.deepEqual(client.getQueryData(publicKey), { ok: true });
});

test('clearAdminCareOfferCache removes only the targeted staff account care-offer queries', () => {
  const client = createQueryClient();
  const admin1List = adminCareOffersOptions('admin-1').queryKey;
  const admin1Item = adminCareOfferKey('admin-1', OFFER_ID);
  const memberKey = memberCareOfferKey(PLOT_ID, 'admin-1');

  client.setQueryData(admin1List, { offers: [{ id: OFFER_ID }], hasMore: false });
  client.setQueryData(admin1Item, { id: OFFER_ID });
  client.setQueryData(memberKey, { plotId: PLOT_ID, isAssignedCarer: false, canOffer: true, offer: null });

  clearAdminCareOfferCache(client, 'admin-1');

  assert.equal(client.getQueryData(admin1List), undefined);
  assert.equal(client.getQueryData(admin1Item), undefined);
  assert.deepEqual(client.getQueryData(adminCareOffersKey('admin-1')), undefined);
  assert.ok(client.getQueryData(memberKey));
});

test('refreshAfterCareOfferReview invalidates UUID and Display ID plot caches, people, and offer queries', async () => {
  const client = createQueryClient();
  const uuidPlotKey = plotQueryOptions(PLOT_ID, 'admin-1').queryKey;
  const displayPlotKey = plotQueryOptions(DISPLAY_ID.toLowerCase(), 'admin-1').queryKey;
  const memberKey = memberCareOfferKey(PLOT_ID, 'member-1');
  const queueKey = adminCareOffersOptions('admin-1').queryKey;
  const peopleKey = ['people', 1, ''];

  client.setQueryData(uuidPlotKey, { id: PLOT_ID, displayId: DISPLAY_ID, assignedVolunteers: [] });
  client.setQueryData(displayPlotKey, { id: PLOT_ID, displayId: DISPLAY_ID, assignedVolunteers: [] });
  client.setQueryData(memberKey, { plotId: PLOT_ID, isAssignedCarer: false, canOffer: false, offer: { id: OFFER_ID, status: 'pending' } });
  client.setQueryData(queueKey, { offers: [{ id: OFFER_ID }], hasMore: false });
  client.setQueryData(peopleKey, { people: [], lastPage: 1 });

  await refreshAfterCareOfferReview(client, {
    plotId: PLOT_ID,
    routeId: DISPLAY_ID.toLowerCase(),
    displayId: DISPLAY_ID,
    accountId: 'admin-1',
    includePlotDetails: true,
    includePeople: true,
  });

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
