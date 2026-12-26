import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { validate as isUuid } from 'uuid';
import Api from './Api.js';
import { isActiveAdmin, isActiveUser } from './auth-session.js';

export const EXPLORE_PAGE_SIZE = 25;

const CANONICAL_DISPLAY_ID = /^PG-(\d{4,})$/i;
const MAX_DISPLAY_NUMBER = 2147483647;

export function isGardenDisplayId (value) {
  if (typeof value !== 'string') return false;
  const match = CANONICAL_DISPLAY_ID.exec(value);
  if (!match) return false;
  const digits = match[1];
  const number = Number(digits);
  return Number.isInteger(number) && number >= 1 && number <= MAX_DISPLAY_NUMBER &&
    String(number).padStart(4, '0') === digits;
}

export function normalizePlotRouteKey (id) {
  if (typeof id !== 'string') return id;
  if (isUuid(id)) return id.toLowerCase();
  if (isGardenDisplayId(id)) return id.toUpperCase();
  return id;
}

export const plotStageLabels = {
  potential: 'Potential site', preparing: 'Preparing', active: 'Active', paused: 'Paused', archived: 'Archived',
};

export function plotStageLabel (stage) {
  return plotStageLabels[stage] || 'Stage not recorded';
}

export function plotDisplayName (plot) {
  return plot['Pocket Garden Name'] || 'Pocket garden';
}

export function plotAddress (plot) {
  return plot['Street City Address (for Maps)'] || plot['Street Address'];
}

export function gardenDetailTab (value) {
  return value === 'plants' || value === 'updates' ? value : 'info';
}

export function publicPlotPath (id, detailTab) {
  const path = `/plots/${encodeURIComponent(id)}`;
  const tab = gardenDetailTab(detailTab);
  return tab === 'info' ? path : `${path}?tab=${tab}`;
}

export function publicPlotUrl (id) {
  if (id && typeof window !== 'undefined') return `${window.location.origin}${publicPlotPath(id)}`;
}

export const plotPermissionLabels = {
  unknown: 'Unknown',
  needed: 'Needed',
  progress: 'In progress',
  confirmed: 'Confirmed',
  not_required: 'Not required',
  not_granted: 'Not granted',
};

export function canContributeToPlots (user) {
  return isActiveUser(user);
}

export function canAdministerPlots (user) {
  return isActiveAdmin(user);
}

export function plotCapabilitiesOptions () {
  return queryOptions({
    queryKey: ['plot-capabilities'],
    queryFn: ({ signal }) => Api.plots.capabilities(signal).then(({ data }) => data),
  });
}

export function plotEditorOptions (id, accountId, isStaff) {
  return queryOptions({
    queryKey: ['plot-editor', accountId, normalizePlotRouteKey(id), isStaff],
    queryFn: ({ signal }) => Api.plots.getForEdit(id, signal).then(({ data }) => data),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
}

export function plotEditAccessOptions (id, accountId) {
  return queryOptions({
    queryKey: ['plot-edit-access', normalizePlotRouteKey(id), accountId],
    queryFn: ({ signal }) => Api.plots.editAccess(id, signal).then(({ data }) => data),
    retry: false,
  });
}

export function plotQueryOptions (id) {
  return queryOptions({
    queryKey: ['plot', normalizePlotRouteKey(id)],
    meta: { public: true },
    queryFn: ({ signal }) => Api.plots.get(id, signal).then(({ data }) => data),
  });
}

export const plotPhotosKey = plotId => ['plot-photos', plotId];

export function plotPhotosOptions (plotId, viewerKey) {
  return queryOptions({
    queryKey: [...plotPhotosKey(plotId), viewerKey],
    queryFn: ({ signal }) => Api.plots.photos(plotId, signal).then(({ data }) => data),
  });
}

export function isUnavailableGarden (error) {
  return [403, 404, 410].includes(error?.status);
}

export function plotPlantQueryOptions (plotId, plantId) {
  return queryOptions({
    queryKey: ['plot-plant', plantId.toLowerCase(), normalizePlotRouteKey(plotId)],
    retry: 1,
    queryFn: async ({ signal }) => {
      try {
        const { data } = await Api.plots.getPlant(plotId, plantId, signal);
        return data;
      } catch (error) {
        // Return null instead of throwing so TanStack Query clears stale cached data; otherwise a later network error would resurface it.
        if (isUnavailableGarden(error) || error.status === 422) return null;
        throw error;
      }
    },
  });
}

export function isReservedPlotId (id) {
  // These names resolve to collection endpoints under /api/plots.
  return id === 'capabilities' || id === 'carers';
}

export function plotDetailQueries (id, routeId = id, displayId) {
  const canonicalId = normalizePlotRouteKey(id);
  const routeKey = normalizePlotRouteKey(routeId);
  const displayKey = displayId ? normalizePlotRouteKey(displayId) : undefined;
  return {
    queryKey: ['plot'],
    predicate: ({ queryKey, state }) => queryKey.length === 2 && (
      queryKey[1] === routeKey ||
      queryKey[1] === canonicalId ||
      (displayKey !== undefined && queryKey[1] === displayKey) ||
      state.data?.id === id
    ),
  };
}

export function plotPlantQueriesForPlot (id, routeId = id, displayId) {
  const canonicalId = normalizePlotRouteKey(id);
  const routeKey = normalizePlotRouteKey(routeId);
  const displayKey = displayId ? normalizePlotRouteKey(displayId) : undefined;
  return {
    queryKey: ['plot-plant'],
    predicate: ({ queryKey: [, , plotId], state }) => {
      // Unresolved non-UUID (legacy or Display ID) plotIds have not mapped to a canonical UUID yet, so they might still resolve to this garden.
      return plotId === canonicalId ||
        plotId === routeKey ||
        (displayKey !== undefined && plotId === displayKey) ||
        state.data?.garden?.id === id ||
        (state.data === undefined && !isUuid(plotId));
    },
  };
}

export async function cacheUpdatedPlot (client, plot, fields, routeId = plot.id) {
  const ids = new Set([plot.id, routeId].map(normalizePlotRouteKey));
  const detail = plotDetailQueries(plot.id, routeId, plot.displayId);
  const { staffPermissionNotes, editableFields, ...publicPlot } = plot;
  const changes = Object.fromEntries(fields.filter(field => Object.hasOwn(publicPlot, field)).map(field => [field, publicPlot[field]]));
  const mapChanges = Object.fromEntries(['Pocket Garden Name', 'stage', 'Location Description', 'permissionStatus'].filter((field) => Object.hasOwn(changes, field)).map((field) => [field, changes[field]]));
  const affectsMap = Object.keys(mapChanges).length > 0;
  const viewports = { queryKey: ['plots', 'viewport'] };
  const queries = affectsMap ? [detail, { queryKey: ['plots'] }] : [detail];
  const identity = ['Pocket Garden Name', 'Street Address', 'Street City Address (for Maps)', 'stage'];
  // Other gardens' plant detail pages list this garden by name, address, and archive status.
  if (identity.some(field => Object.hasOwn(changes, field))) queries.push({ queryKey: ['plot-plant'] });
  else if (Object.hasOwn(changes, 'gardenCareNote')) queries.push(plotPlantQueriesForPlot(plot.id, routeId, plot.displayId));
  // Cancel reads that may have started before the save, including empty caches.
  await Promise.all(queries.map((query) => client.cancelQueries(query)));
  const current = client.getQueryData(plotQueryOptions(plot.id).queryKey) ?? client.getQueriesData(detail).find(([, cached]) => cached)?.[1] ?? publicPlot;
  client.setQueriesData(detail, (cached) => cached && { ...cached, ...changes });
  for (const id of ids) {
    const key = plotQueryOptions(id).queryKey;
    if (client.getQueryData(key) === undefined) client.setQueryData(key, { ...current, ...changes });
  }
  if (affectsMap) {
    client.setQueriesData(viewports, (rows) => rows?.map((row) => row.id === plot.id ? { ...row, ...mapChanges } : row));
  }
  for (const query of queries) client.invalidateQueries(query);
}

export function hasCoordinates ({ Latitude, Longitude }) {
  return Number.isFinite(Latitude) && Math.abs(Latitude) <= 90 &&
    Number.isFinite(Longitude) && Math.abs(Longitude) <= 180;
}

export function containsBounds (coverage, visible) {
  return coverage && visible.north <= coverage.north && visible.south >= coverage.south &&
    visible.east <= coverage.east && visible.west >= coverage.west;
}

export function bufferedBounds (visible, padding = 0.25) {
  const latitudePadding = (visible.north - visible.south) * padding;
  const longitudePadding = (visible.east - visible.west) * padding;
  return {
    north: Math.min(90, visible.north + latitudePadding),
    south: Math.max(-90, visible.south - latitudePadding),
    east: Math.min(180, visible.east + longitudePadding),
    west: Math.max(-180, visible.west - longitudePadding),
  };
}

export function plotsQueryOptions (bounds) {
  return queryOptions({
    queryKey: ['plots', 'viewport', bounds],
    meta: { public: true },
    enabled: bounds !== null,
    // Reopening a picker can reuse recent results; saves still invalidate them.
    staleTime: 30_000,
    // Keep markers mounted when opening a popup pans the map and refreshes bounds.
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const plots = [];
      let offset;
      do {
        const response = await Api.plots.index({ ...bounds, offset, pageSize: 100 }, signal);
        plots.push(...response.data);
        offset = response.headers?.['x-next-offset'];
      } while (offset);
      return plots.filter(hasCoordinates);
    },
  });
}

export function exploreQueryOptions ({ query, area, page }, origin) {
  return queryOptions({
    queryKey: ['plots', 'explore', query, page, area ?? null, origin ?? null],
    meta: { public: !origin },
    ...(origin && { gcTime: 0 }),
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const params = {
        ...area,
        search: query || undefined,
        offset: (page - 1) * EXPLORE_PAGE_SIZE,
        pageSize: EXPLORE_PAGE_SIZE,
      };
      const response = origin
        ? await Api.plots.nearby({ ...params, ...origin }, signal)
        : await Api.plots.index({ ...params, sort: 'name' }, signal);
      return { plots: response.data, hasNext: Boolean(response.headers?.['x-next-offset']) };
    },
  });
}
