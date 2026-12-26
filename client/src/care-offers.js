import { queryOptions } from '@tanstack/react-query';
import Api from './Api.js';
import { plotDetailQueries } from './plots.js';

export const CARE_OFFER_PAGE_SIZE = 25;
export const PLOT_PENDING_CARE_OFFERS_PAGE_SIZE = 10;
export const CARE_OFFER_ELIGIBLE_STAGES = ['potential', 'preparing', 'active', 'paused'];

export function canGuestSeeCareOfferPrompt (plot) {
  return Boolean(plot && CARE_OFFER_ELIGIBLE_STAGES.includes(plot.stage));
}

export function isAuthLostError (error) {
  return error?.status === 401 || error?.status === 403;
}

export function isUncertainCareOfferError (error) {
  return Boolean(error && error.name !== 'AbortError' && (!error.status || error.status >= 500));
}

export const memberCareOfferKey = (plotId, accountId) => ['plot-care-offer', plotId, accountId];

export function memberCareOfferOptions (plotId, accountId) {
  return queryOptions({
    queryKey: memberCareOfferKey(plotId, accountId),
    queryFn: ({ signal }) => Api.plots.getCareOffer(plotId, signal).then(({ data }) => data),
    retry: false,
  });
}

export function memberCareOfferVerifyOptions (plotId, accountId) {
  return queryOptions({
    queryKey: ['plot-care-offer-verify', plotId, accountId],
    queryFn: ({ signal }) => Api.plots.getCareOffer(plotId, signal).then(({ data }) => data),
    retry: false,
    networkMode: 'always',
    staleTime: 0,
    gcTime: 0,
  });
}

export const adminCareOffersKey = (staffAccountId) => ['admin-care-offers', staffAccountId];

export function adminCareOffersOptions (staffAccountId, { plotId, page = 1, pageSize = CARE_OFFER_PAGE_SIZE } = {}) {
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

export const adminCareOfferKey = (staffAccountId, offerId) => ['admin-care-offer', staffAccountId, offerId];

export function adminCareOfferOptions (staffAccountId, offerId) {
  return queryOptions({
    queryKey: adminCareOfferKey(staffAccountId, offerId),
    queryFn: ({ signal }) => Api.adminCareOffers.get(offerId, signal).then(({ data }) => data),
    retry: false,
    networkMode: 'always',
    staleTime: 0,
    gcTime: 0,
  });
}

export function clearAdminCareOfferCache (client, staffAccountId) {
  client.removeQueries({ queryKey: adminCareOffersKey(staffAccountId) });
  client.removeQueries({ queryKey: ['admin-care-offer', staffAccountId] });
}

export async function refreshPlotDetailsForCareOffer (client, { plotId, routeId, displayId, accountId }) {
  const detail = plotDetailQueries(plotId, routeId, accountId, displayId);
  await client.cancelQueries(detail);
  client.invalidateQueries(detail);
}

export async function refreshAfterCareOfferReview (client, { plotId, routeId, displayId, accountId, includePlotDetails = false, includePeople = false }) {
  const queries = [
    { queryKey: ['admin-care-offers'] },
    ...(plotId ? [{ queryKey: ['plot-care-offer', plotId] }] : []),
    ...(includePlotDetails && plotId ? [plotDetailQueries(plotId, routeId, accountId, displayId)] : []),
    ...(includePeople ? [{ queryKey: ['people'] }] : []),
  ];
  await Promise.all(queries.map((query) => client.cancelQueries(query)));
  for (const query of queries) client.invalidateQueries(query);
}
