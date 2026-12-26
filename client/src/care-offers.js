import { queryOptions } from '@tanstack/react-query';
import Api from './Api.js';
import { accountSignal } from './auth-session.js';
import { plotDetailQueries } from './plots.js';

const CARE_OFFER_ELIGIBLE_STAGES = ['potential', 'preparing', 'active', 'paused'];

export function isCareOfferStage (plot) {
  return CARE_OFFER_ELIGIBLE_STAGES.includes(plot?.stage);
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

export function adminCareOffersOptions (staffAccountId, { plotId, page = 1, pageSize = 25 } = {}) {
  const offset = (page - 1) * pageSize;
  return queryOptions({
    queryKey: ['admin-care-offers', staffAccountId, { plotId: plotId ?? null, offset, pageSize }],
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await Api.adminCareOffers.index({ plotId, offset, pageSize }, signal);
      return {
        offers: response.data,
        hasMore: response.headers?.['x-next-offset'] != null,
      };
    },
  });
}

export async function refreshPlotDetailsForCareOffer (client, { plotId, routeId, displayId, accountId }) {
  const signal = accountSignal(client);
  const detail = plotDetailQueries(plotId, routeId, accountId, displayId);
  await client.cancelQueries(detail);
  if (!signal.aborted) client.invalidateQueries(detail);
}

export async function refreshAfterCareOfferReview (client, { accountId, plot, status, account }) {
  const queries = [
    { queryKey: ['admin-care-offers', accountId] },
    { queryKey: memberCareOfferKey(plot.id, accountId) },
  ];
  if (status === 'confirmed' || status === 'conflict') {
    queries.push(plotDetailQueries(plot.id, plot.id, accountId, plot.displayId), { queryKey: ['people'] });
  }
  await Promise.all(queries.map(query => client.cancelQueries(query)));
  if (!account.aborted) await Promise.all(queries.map(query => client.invalidateQueries(query)));
}
