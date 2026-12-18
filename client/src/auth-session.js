import { authPath, loginDestination } from './LoginDestination.js';

// Mutation callbacks can outlive their screen, even through logout and a new
// login by the same person. Capture this signal when a private write starts.
const accounts = new WeakMap();

export function accountSignal (client) {
  if (!accounts.has(client)) accounts.set(client, new AbortController());
  return accounts.get(client).signal;
}

export function isActiveUser (user) {
  return Boolean(user?.emailVerified && !user.banned);
}

export function isActiveAdmin (user) {
  return Boolean(isActiveUser(user) && user.isAdmin);
}

export function clearAccountQueries (queryClient) {
  accounts.get(queryClient)?.abort();
  clearMutations(queryClient.getMutationCache());
  accounts.delete(queryClient);
  queryClient.removeQueries({ predicate: query => !query.meta?.public });
}

function clearMutations (cache) {
  for (const mutation of cache.getAll()) {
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
