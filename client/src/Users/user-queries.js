import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import Api from '../Api.js';

const USERS_PAGE_SIZE = 25;

export function usersQueryOptions (page) {
  return queryOptions({
    queryKey: ['users', page],
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data, headers } = await Api.users.index({
        offset: (page - 1) * USERS_PAGE_SIZE,
        pageSize: USERS_PAGE_SIZE,
      }, signal);
      return { users: data, hasMore: headers?.['x-next-offset'] != null };
    },
  });
}

export function userQueryOptions (id) {
  return queryOptions({
    queryKey: ['users', id],
    queryFn: ({ signal }) => Api.users.get(id, signal).then(({ data }) => data),
  });
}
