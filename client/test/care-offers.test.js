import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accountSignal, clearAccountQueries } from '../src/auth-session.js';
import {
  adminCareOffersOptions,
  isCareOfferStage,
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

test('isCareOfferStage allows active lifecycle stages and hides archived or unrecorded stages', () => {
  for (const stage of ['potential', 'preparing', 'active', 'paused']) {
    assert.equal(isCareOfferStage({ stage }), true, stage);
  }
  for (const stage of ['archived', null, undefined]) {
    assert.equal(isCareOfferStage({ stage }), false, String(stage));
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

test('review resets only the reviewer’s queue and invalidates plot aliases, people, and member status', async () => {
  const client = createQueryClient();
  const uuidPlotKey = plotQueryOptions(PLOT_ID, 'admin-1').queryKey;
  const displayPlotKey = plotQueryOptions(DISPLAY_ID.toLowerCase(), 'admin-1').queryKey;
  const memberKey = memberCareOfferKey(PLOT_ID, 'admin-1');
  const queueKey = adminCareOffersOptions('admin-1').queryKey;
  const peopleKey = ['people', 1, ''];

  client.setQueryData(uuidPlotKey, { id: PLOT_ID, displayId: DISPLAY_ID, assignedVolunteers: [] });
  client.setQueryData(displayPlotKey, null);
  client.setQueryData(memberKey, { plotId: PLOT_ID, isAssignedCarer: false, canOffer: false, offer: { id: OFFER_ID, status: 'pending' } });
  client.setQueryData(queueKey, { offers: [{ id: OFFER_ID }], hasMore: false });
  client.setQueryData(peopleKey, { people: [], lastPage: 1 });

  const otherQueue = adminCareOffersOptions('admin-2').queryKey;
  client.setQueryData(otherQueue, { offers: [] });
  await refreshAfterCareOfferReview(client, {
    accountId: 'admin-1',
    plot: { id: PLOT_ID, displayId: DISPLAY_ID },
    status: 'confirmed',
    account: accountSignal(client),
  });
  assert.deepEqual(client.getQueryData(otherQueue), { offers: [] });
  assert.equal(client.getQueryData(queueKey), undefined);

  for (const key of [uuidPlotKey, displayPlotKey, memberKey, peopleKey]) {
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
