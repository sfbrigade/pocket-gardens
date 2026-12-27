import { queryOptions } from '@tanstack/react-query';
import Api from '../../Api.js';
import { keepPageWhen, pageParams, totalPages } from '../admin-pagination.js';

export function peopleQueryOptions (page, search) {
  return queryOptions({
    queryKey: ['people', page, search],
    placeholderData: keepPageWhen(([, , term]) => term === search),
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, headers } = await Api.people.index({
        ...pageParams(page),
        ...(search ? { search } : {}),
      }, signal);
      return { people: data, lastPage: totalPages(headers) };
    },
  });
}

export function personQueryOptions (id) {
  return queryOptions({
    queryKey: ['people', id],
    queryFn: ({ signal }) => Api.people.get(id, signal).then(({ data }) => data),
    retry: false,
  });
}

export function participationOptions (id, page) {
  const pageSize = 25;
  return queryOptions({
    queryKey: ['maintenanceRecords', id, page],
    placeholderData: keepPageWhen(([, personId]) => personId === id),
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, headers } = await Api.maintenance.index({ volunteerId: id, offset: (page - 1) * pageSize, pageSize }, signal);
      return { records: data, hasMore: headers?.['x-next-offset'] != null };
    },
  });
}
