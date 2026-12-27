import { queryOptions } from '@tanstack/react-query';
import Api from '../../Api.js';
import { keepPageWhen } from '../admin-pagination.js';

const PEOPLE_PAGE_SIZE = 25;

export function peopleQueryOptions (page, search) {
  return queryOptions({
    queryKey: ['people', page, search],
    placeholderData: keepPageWhen(([, , term]) => term === search),
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, headers } = await Api.people.index({
        offset: (page - 1) * PEOPLE_PAGE_SIZE,
        pageSize: PEOPLE_PAGE_SIZE,
        ...(search ? { search } : {}),
      }, signal);
      return { people: data, lastPage: Math.ceil(Number(headers['x-total-count'] ?? 0) / PEOPLE_PAGE_SIZE) };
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
