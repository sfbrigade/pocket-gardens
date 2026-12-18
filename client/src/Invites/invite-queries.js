import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import Api from '../Api.js';

export function invitesQueryOptions (page) {
  return queryOptions({
    queryKey: ['invites', page],
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const response = await Api.invites.index(page, signal);
      return { invites: response.data, lastPage: Api.calculateLastPage(response, page) };
    },
  });
}

export const unavailableInvite = error => [404, 410, 422].includes(error?.status);

export function inviteQueryOptions (id) {
  return queryOptions({
    queryKey: ['invite', id],
    queryFn: ({ signal }) => Api.invites.get(id, signal).then(({ data }) => data),
    retry: (count, error) => !unavailableInvite(error) && count < 2,
  });
}
