import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import Api from '../Api.js';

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
