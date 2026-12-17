import { queryOptions } from '@tanstack/react-query';
import Api from '../Api.js';

export function stageVerificationOptions (accountId, plotId) {
  return queryOptions({
    queryKey: ['plot-stage-verification', accountId, plotId],
    queryFn: ({ signal }) => Api.plots.get(plotId, signal).then(({ data }) => data),
    retry: false,
    networkMode: 'always',
    staleTime: 0,
    gcTime: 0,
  });
}

export function needsVerification (error) {
  return !!error && error.name !== 'AbortError' && (!error.status || error.status === 409 || error.status >= 500);
}

// Only the latest move and its latest check need to survive a remount.
export function discardSettled (client, mutationKey) {
  const cache = client.getMutationCache();
  for (const mutation of cache.findAll({ mutationKey, exact: true })) {
    if (mutation.state.status !== 'pending') cache.remove(mutation);
  }
}
