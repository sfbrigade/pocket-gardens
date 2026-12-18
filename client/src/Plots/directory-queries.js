import { infiniteQueryOptions } from '@tanstack/react-query';
import Api from '../Api.js';

function directoryOptions (key, search, load) {
  return infiniteQueryOptions({
    queryKey: [key, search],
    initialPageParam: 0,
    queryFn: async ({ signal, pageParam }) => {
      const { data, headers } = await load({ search, pageSize: 10, offset: pageParam }, signal);
      return { items: data, nextOffset: headers?.['x-next-offset'] };
    },
    getNextPageParam: page => page.nextOffset,
  });
}

export const carerDirectoryOptions = search => directoryOptions('carer-directory', search, Api.plots.carers);
export const plantDirectoryOptions = search => directoryOptions('plant-directory', search, Api.plants.index);
