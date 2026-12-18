import { queryOptions } from '@tanstack/react-query';
import Api from '../../Api.js';
import { keepPageWhen } from '../admin-pagination.js';
import { PLANT_LIBRARY_PAGE_SIZE } from './admin-plants.js';

export function plantLibraryOptions (search, page) {
  return queryOptions({
    queryKey: ['admin-plants', 'list', search, page],
    placeholderData: keepPageWhen(([, , term]) => term === search),
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, headers } = await Api.adminPlants.index({
        offset: (page - 1) * PLANT_LIBRARY_PAGE_SIZE,
        pageSize: PLANT_LIBRARY_PAGE_SIZE,
        ...(search ? { search } : {}),
      }, signal);
      return { plants: data, hasMore: headers?.['x-next-offset'] != null };
    },
  });
}

export function plantSuggestionsOptions (search, pageSize) {
  return queryOptions({
    queryKey: ['admin-plants', 'suggestions', search, pageSize],
    queryFn: ({ signal }) => Api.adminPlants.index({ search, pageSize }, signal).then(({ data }) => data),
    retry: false,
  });
}

export function adminPlantOptions (id, edit = false) {
  return queryOptions({
    queryKey: ['admin-plants', edit ? 'edit' : 'detail', id],
    queryFn: ({ signal }) => Api.adminPlants.get(id, signal).then(({ data }) => data),
    ...(edit && { gcTime: 0, staleTime: Infinity }),
    networkMode: 'always',
    retry: false,
  });
}
