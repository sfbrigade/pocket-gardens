import { queryOptions } from '@tanstack/react-query';
import Api from './Api.js';
import { pageParams } from './pagination.js';
import { plotDetailQueries } from './plots.js';

export function isCareOfferStage (plot) {
  return ['potential', 'preparing', 'active', 'paused'].includes(plot?.stage);
}

export function isAuthLostError (error) {
  return error?.status === 401 || error?.status === 403;
}

export function isUncertainCareOfferError (error) {
  return Boolean(error && error.name !== 'AbortError' && (!error.status || error.status >= 500));
}

// A lost response calls for a read. Retrying the write could repeat a decision.
export async function saveOrVerifyCareOffer ({ account, verify }, save, check) {
  account.throwIfAborted();
  if (!verify) {
    try {
      return (await save()).data;
    } catch (error) {
      if (account.aborted || !isUncertainCareOfferError(error)) throw error;
    }
  }
  return (await check()).data;
}

export const memberCareOfferKey = (plotId, accountId) => ['plot-care-offer', plotId, accountId];

export function memberCareOfferOptions (plotId, accountId) {
  return queryOptions({
    queryKey: memberCareOfferKey(plotId, accountId),
    queryFn: ({ signal }) => Api.plots.getCareOffer(plotId, signal).then(({ data }) => data),
    retry: false,
  });
}

export function adminCareOffersOptions (staffAccountId, { plotId, page = 1, pageSize } = {}) {
  const pagination = pageParams(page, pageSize);
  return queryOptions({
    queryKey: ['admin-care-offers', staffAccountId, { plotId: plotId ?? null, ...pagination }],
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await Api.adminCareOffers.index({ plotId, ...pagination }, signal);
      return {
        offers: response.data,
        hasMore: response.headers?.['x-next-offset'] != null,
      };
    },
  });
}

export async function refreshAfterCareOfferReview (client, { accountId, plot, status, account }) {
  const queries = [{ queryKey: memberCareOfferKey(plot.id, accountId) }];
  if (status === 'confirmed' || status === 'conflict') {
    queries.push(plotDetailQueries(plot.id, plot.id, accountId, plot.displayId), { queryKey: ['people'] });
  }
  await Promise.all(queries.map(query => client.cancelQueries(query)));
  if (account.aborted) return;
  await Promise.all([
    // Invalidation alone leaves resolved decisions actionable when refetch pauses offline.
    client.resetQueries({ queryKey: ['admin-care-offers', accountId] }),
    ...queries.map(query => client.invalidateQueries(query)),
  ]);
}
