import { queryOptions } from '@tanstack/react-query';
import Api from '../Api.js';

export function plotPlantQueryOptions (plotId, plantId) {
  return queryOptions({
    queryKey: ['plot-plant', plotId, plantId],
    meta: { public: true },
    queryFn: ({ signal }) => Api.plots.getPlant(plotId, plantId, signal).then(({ data }) => data),
    retry: (attempt, error) => !isUnavailablePlotPlant(error) && attempt < 1,
  });
}

export function isUnavailablePlotPlant (error) {
  return [403, 404, 410, 422].includes(error?.status);
}

export function plotPlantQueriesForPlot (id, routeId = id) {
  return {
    queryKey: ['plot-plant'],
    // An initial read through a legacy link may not have a canonical ID yet.
    predicate: ({ queryKey, state }) => queryKey[1] === id || queryKey[1] === routeId || !state.data || state.data.garden.id === id,
  };
}

export async function invalidatePlotPlants (client, plotId) {
  const queries = plotId ? plotPlantQueriesForPlot(plotId) : { queryKey: ['plot-plant'] };
  await client.cancelQueries(queries);
  client.invalidateQueries(queries);
}

export function plotPlantQueriesForPlant (id) {
  return { queryKey: ['plot-plant'], predicate: ({ queryKey }) => queryKey[2].toLowerCase() === id.toLowerCase() };
}
