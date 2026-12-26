import { queryOptions } from '@tanstack/react-query';
import { validate as isUuid } from 'uuid';
import Api from './Api.js';
import { isActiveAdmin, isActiveUser } from './auth-session.js';

export const EXPLORE_PAGE_SIZE = 25;

function isGardenDisplayId (value) {
  const match = /^PG-(\d{4}|[1-9]\d{4,9})$/i.exec(value);
  return !!match && Number(match[1]) > 0 && Number(match[1]) <= 2147483647;
}

function normalizePlotRouteKey (id) {
  if (typeof id !== 'string') return id;
  if (isUuid(id)) return id.toLowerCase();
  if (isGardenDisplayId(id)) return id.toUpperCase();
  return id;
}

function plotRouteKeys (id, routeId, displayId) {
  return new Set([id, routeId, displayId].filter(Boolean).map(normalizePlotRouteKey));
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

export function plotPlantsEditorOptions (id, accountId) {
  return queryOptions({
    queryKey: ['plot-plants-editor', accountId, normalizePlotRouteKey(id)],
    queryFn: ({ signal }) => Api.plots.get(id, signal, 'same-origin').then(({ data }) => data),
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

// A cookie can change in another tab before the session refreshes here.
export const gardenCredentials = account => account === 'anonymous' ? 'omit' : 'same-origin';

export const plotPhotosKey = plotId => ['plot-photos', plotId];
export const maintenanceHistoryKey = plotId => ['plot-history', plotId];

// TanStack retains previous data on errors. A definitive denial on any garden
// endpoint must also withdraw the other views, even if the next read is offline.
export async function gardenResponse (request, { client, queryKey, signal, pageParam }) {
  try {
    return await request;
  } catch (error) {
    if (signal.aborted || !isUnavailableGarden(error)) throw error;
    const [source, routeId, viewer] = queryKey;
    const account = viewer.split(':')[0];
    const cached = client.getQueryData(plotQueryOptions(routeId, account).queryKey);
    const id = cached?.id ?? routeId;
    const detail = plotDetailQueries(id, routeId, account, cached?.displayId);
    if (source !== 'plot') client.cancelQueries(detail);
    client.setQueriesData(detail, () => null);
    for (const key of [plotPhotosKey(id), maintenanceHistoryKey(id)]) {
      if (key[0] !== source || pageParam) {
        client.removeQueries({ queryKey: key, predicate: query => query.queryKey[2].split(':')[0] === account });
      }
    }
    updateGardenReferences(client, account, id, null);
    return null;
  }
}

export function plotQueryOptions (id, account = 'anonymous') {
  return queryOptions({
    queryKey: ['plot', normalizePlotRouteKey(id), account],
    queryFn: async context => {
      const response = await gardenResponse(Api.plots.get(id, context.signal, gardenCredentials(account)), context);
      return response?.data ?? null;
    },
  });
}

export function plotPhotosOptions (plotId, viewerKey) {
  return queryOptions({
    queryKey: [...plotPhotosKey(plotId), viewerKey],
    queryFn: async context => {
      const response = await gardenResponse(Api.plots.photos(plotId, context.signal, gardenCredentials(viewerKey)), context);
      return response?.data ?? { visits: [] };
    },
  });
}

function isUnavailableGarden (error) {
  return [403, 404, 410].includes(error?.status);
}

export function plotPlantQueryOptions (plotId, plantId, account = 'anonymous') {
  return queryOptions({
    queryKey: ['plot-plant', plantId.toLowerCase(), normalizePlotRouteKey(plotId), account],
    retry: 1,
    queryFn: async ({ signal }) => {
      try {
        const { data } = await Api.plots.getPlant(plotId, plantId, signal, gardenCredentials(account));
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

export function plotDetailQueries (id, routeId = id, account, displayId) {
  const keys = plotRouteKeys(id, routeId, displayId);
  return {
    queryKey: ['plot'],
    predicate: ({ queryKey, state }) => (!account || queryKey[2] === account) && (keys.has(queryKey[1]) || state.data?.id === id),
  };
}

export function plotPlantQueriesForPlot (id, routeId, displayId) {
  const keys = plotRouteKeys(id, routeId, displayId);
  return {
    queryKey: ['plot-plant'],
    predicate: ({ queryKey: [, , plotId], state }) => {
      if (keys.has(plotId) || state.data?.garden?.id === id) return true;
      // Only a pending Display ID read can still resolve to this garden when displayId is unknown.
      return state.data === undefined && !displayId && isGardenDisplayId(plotId);
    },
  };
}

function updateGardenReferences (client, account, id, changes) {
  const forAccount = query => query.queryKey.at(-1) === account;
  const matches = row => row.id === id;
  function updateRows (rows, fields) {
    if (!rows?.some(matches)) return;
    return fields
      ? rows.map(row => matches(row) ? { ...row, ...fields } : row)
      : rows.filter(row => !matches(row));
  }
  client.setQueriesData({ queryKey: ['plots', 'viewport'], predicate: forAccount }, rows => updateRows(rows, changes));
  client.setQueriesData({ queryKey: ['plots', 'explore'], predicate: forAccount }, page => {
    const plots = updateRows(page?.plots, changes);
    if (plots) return { ...page, plots };
  });
  if (changes && !changes.stage) return;
  client.setQueriesData({ queryKey: ['plot-plant'], predicate: forAccount }, data => {
    if (data?.garden?.id === id) return changes ? { ...data, garden: { ...data.garden, stage: changes.stage } } : null;
    const otherGardens = updateRows(data?.otherGardens, changes && changes.stage !== 'archived' ? { stage: changes.stage } : null);
    if (otherGardens) return { ...data, otherGardens };
  });
}

export async function cacheUpdatedPlot (client, plot, fields, routeId = plot.id, account = 'anonymous', signal) {
  if (signal?.aborted) return;
  const ids = plotRouteKeys(plot.id, routeId, plot.displayId);
  const detail = plotDetailQueries(plot.id, routeId, account, plot.displayId);
  const { staffPermissionNotes, pauseReason, staffPauseReason, editableFields, ...publicPlot } = plot;
  const changes = Object.fromEntries(fields.filter(field => Object.hasOwn(publicPlot, field)).map(field => [field, publicPlot[field]]));
  const mapChanges = Object.fromEntries(['Pocket Garden Name', 'stage', 'Location Description', 'permissionStatus'].filter((field) => Object.hasOwn(changes, field)).map((field) => [field, changes[field]]));
  const affectsMap = Object.keys(mapChanges).length > 0;
  const queries = affectsMap ? [detail, { queryKey: ['plots'] }] : [detail];
  const identity = ['Pocket Garden Name', 'Street Address', 'Street City Address (for Maps)', 'stage'];
  // Other gardens' plant detail pages list this garden by name, address, and archive status.
  if (identity.some(field => Object.hasOwn(changes, field))) queries.push({ queryKey: ['plot-plant'] });
  else if (Object.hasOwn(changes, 'gardenCareNote')) queries.push(plotPlantQueriesForPlot(plot.id, routeId, plot.displayId));
  // Cancel reads that may have started before the save, including empty caches.
  await Promise.all(queries.map((query) => client.cancelQueries(query)));
  if (signal?.aborted) return;
  const current = client.getQueryData(plotQueryOptions(plot.id, account).queryKey) ?? client.getQueriesData(detail).find(([, cached]) => cached)?.[1] ?? publicPlot;
  client.setQueriesData(detail, (cached) => cached && { ...cached, ...changes });
  for (const id of ids) {
    const key = plotQueryOptions(id, account).queryKey;
    if (client.getQueryData(key) === undefined) client.setQueryData(key, { ...current, ...changes });
  }
  if (affectsMap) updateGardenReferences(client, account, plot.id, mapChanges);
  for (const query of queries) client.invalidateQueries(query);
}

function countsAsOtherGarden (planting) {
  return !!planting && planting.state === 'current' && planting.quantity !== 0;
}

export async function syncPlotPlantCaches (client, plot, {
  routeId = plot.id,
  accountId = 'anonymous',
  signal,
  previousPlants = [],
  updates = [],
  additions = [],
  createdNewPlant = false,
} = {}) {
  await cacheUpdatedPlot(client, plot, ['plants'], routeId, accountId, signal);
  if (signal?.aborted) return;

  const beforeById = new Map(previousPlants.map(plant => [plant.plantId, plant]));
  const afterById = new Map((plot.plants ?? []).map(plant => [plant.plantId, plant]));
  const addedIds = [...afterById.keys()].filter(id => !beforeById.has(id));
  const updatedIds = updates.map(entry => entry.plantId);
  const affectedIds = [...new Set([...updatedIds, ...addedIds])];

  const thisGardenPlants = plotPlantQueriesForPlot(plot.id, routeId, plot.displayId);
  const queriesToCancel = [thisGardenPlants];
  const queriesToInvalidate = [thisGardenPlants];

  const otherGardenAffectedIds = affectedIds.filter(plantId => (
    countsAsOtherGarden(beforeById.get(plantId)) !== countsAsOtherGarden(afterById.get(plantId))
  ));
  for (const plantId of otherGardenAffectedIds) {
    const query = { queryKey: ['plot-plant', plantId.toLowerCase()] };
    queriesToCancel.push(query);
    queriesToInvalidate.push(query);
  }

  const hasAdditions = addedIds.length > 0 || additions.length > 0;
  if (hasAdditions) {
    const explore = { queryKey: ['plots', 'explore'] };
    const adminList = { queryKey: ['admin-plants', 'list'] };
    queriesToCancel.push(explore, adminList);
    queriesToInvalidate.push(explore, adminList);
  }

  const adminDetailIds = affectedIds.filter(plantId => {
    const before = beforeById.get(plantId);
    const after = afterById.get(plantId);
    return !before || before.state !== after?.state;
  });
  for (const plantId of adminDetailIds) {
    const detail = { queryKey: ['admin-plants', 'detail', plantId] };
    const edit = { queryKey: ['admin-plants', 'edit', plantId] };
    queriesToCancel.push(detail, edit);
    queriesToInvalidate.push(detail, edit);
  }

  if (createdNewPlant) {
    const directory = { queryKey: ['plant-directory'] };
    queriesToCancel.push(directory);
    queriesToInvalidate.push(directory);
  }

  await Promise.all(queriesToCancel.map(query => client.cancelQueries(query)));
  if (signal?.aborted) return;

  // Patch cached plant-detail records for this garden directly so returning
  // immediately displays saved values even if connectivity drops right after save.
  client.setQueriesData({
    ...thisGardenPlants,
    predicate: query => thisGardenPlants.predicate(query) && query.queryKey.at(-1) === accountId,
  }, cached => {
    if (!cached?.planting) return cached;
    const next = afterById.get(cached.planting.plantId);
    if (!next) return cached;
    return {
      ...cached,
      planting: {
        plantId: next.plantId,
        state: next.state,
        quantity: next.quantity,
        notes: next.notes,
      },
    };
  });

  for (const query of queriesToInvalidate) client.invalidateQueries(query);
  if (createdNewPlant) {
    client.invalidateQueries({ queryKey: ['admin-plants', 'suggestions'], refetchType: 'none' });
  }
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

export function plotsQueryOptions (bounds, account = 'anonymous') {
  return queryOptions({
    queryKey: ['plots', 'viewport', bounds, account],
    enabled: bounds !== null,
    // Reopening a picker can reuse recent results; saves still invalidate them.
    staleTime: 30_000,
    // Keep markers mounted when opening a popup pans the map and refreshes bounds.
    placeholderData: (data, previous) => previous?.queryKey.at(-1) === account ? data : undefined,
    queryFn: async ({ signal }) => {
      const plots = [];
      let offset;
      do {
        const response = await Api.plots.index({ ...bounds, offset, pageSize: 100 }, signal, gardenCredentials(account));
        plots.push(...response.data);
        offset = response.headers?.['x-next-offset'];
      } while (offset);
      return plots.filter(hasCoordinates);
    },
  });
}

export function exploreQueryOptions ({ query, area, page }, origin, account = 'anonymous') {
  return queryOptions({
    queryKey: ['plots', 'explore', query, page, area ?? null, origin ?? null, account],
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
        ? await Api.plots.nearby({ ...params, ...origin }, signal, gardenCredentials(account))
        : await Api.plots.index({ ...params, sort: 'name' }, signal, gardenCredentials(account));
      return { plots: response.data, hasNext: Boolean(response.headers?.['x-next-offset']) };
    },
  });
}
