import { authPath, loginDestination } from './LoginDestination.js';
import { isPlotDetailKey, isPublicPlotList } from './plot-keys.js';

// Mutation callbacks can outlive their screen, even through logout and a new
// login by the same person. Capture this signal when a private write starts.
const accounts = new WeakMap();

export function accountSignal (client) {
  if (!accounts.has(client)) accounts.set(client, new AbortController());
  return accounts.get(client).signal;
}

export const profileKey = (id) => ['users', 'me', id];

export function isActiveAdmin (user) {
  return Boolean(user?.isAdmin && user.emailVerified && !user.banned);
}

export function clearAccountQueries (queryClient) {
  accounts.get(queryClient)?.abort();
  clearStageRecovery(queryClient.getMutationCache());
  accounts.delete(queryClient);
  queryClient.removeQueries({
    predicate: ({ queryKey }) => !isPlotDetailKey(queryKey) && !isPublicPlotList(queryKey),
  });
}

function clearStageRecovery (cache) {
  for (const mutation of cache.getAll()) {
    if (!['plot-stage', 'plot-stage-verify'].includes(mutation.options.mutationKey?.[0])) continue;
    if (mutation.state.status !== 'pending') {
      cache.remove(mutation);
      continue;
    }
    // Leave pending operations visible to isMutating until they finish.
    const unsubscribe = cache.subscribe(event => {
      if (event.mutation !== mutation || (event.type !== 'removed' && mutation.state.status === 'pending')) return;
      unsubscribe();
      if (event.type !== 'removed') cache.remove(mutation);
    });
  }
}

export function magicLinkConfirmationURL (token, destination) {
  const from = loginDestination(destination);
  return `/api/auth/magic-link/verify?${new URLSearchParams({
    token,
    callbackURL: from,
    errorCallbackURL: authPath('/auth/magic-link', from),
  })}`;
}
