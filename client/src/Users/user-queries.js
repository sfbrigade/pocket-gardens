import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import Api from '../Api.js';
import { pageParams, totalPages } from '../pagination.js';

export function usersQueryOptions (page) {
  return queryOptions({
    queryKey: ['users', page],
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const { data, headers } = await Api.users.index(pageParams(page), signal);
      return { users: data, lastPage: totalPages(headers) };
    },
  });
}

export function userQueryOptions (id) {
  return queryOptions({
    queryKey: ['users', id],
    queryFn: ({ signal }) => Api.users.get(id, signal).then(({ data }) => data),
  });
}
