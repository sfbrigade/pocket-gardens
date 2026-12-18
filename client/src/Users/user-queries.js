import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import Api from '../Api.js';
import { profileKey } from '../auth-session.js';

export function usersQueryOptions (page) {
  return queryOptions({
    queryKey: ['users', page],
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const response = await Api.users.index(page, signal);
      return { users: response.data, lastPage: Api.calculateLastPage(response, page) };
    },
  });
}

export function userQueryOptions (id) {
  return queryOptions({
    queryKey: ['users', id],
    queryFn: ({ signal }) => Api.users.get(id, signal).then(({ data }) => data),
  });
}

export function profileQueryOptions (identity, refetchSession) {
  return queryOptions({
    queryKey: profileKey(identity),
    queryFn: async ({ signal }) => {
      const { data, status } = await Api.users.me(signal);
      signal.throwIfAborted();
      // Only the SDK can establish identity. Ask it to recheck a missing or mismatched session.
      if (status === 204 || (status === 200 && data?.id !== identity)) {
        await refetchSession();
        signal.throwIfAborted();
      }
      if (status !== 200 || data?.id !== identity) throw new Error('Unable to load your account. Please try again.');
      return data;
    },
  });
}
