import { infiniteQueryOptions, queryOptions, useQuery } from '@tanstack/react-query';
import Api from '../Api.js';
import { useAuthContext } from '../AuthContext.js';

export function maintenanceCapabilitiesOptions (account) {
  return queryOptions({
    queryKey: ['maintenance-capabilities', account],
    queryFn: ({ signal }) => Api.maintenance.capabilities(signal).then(({ data }) => data),
  });
}

export function useMaintenanceCapabilities (enabled = true) {
  const { user, isPending } = useAuthContext();
  const account = user?.id ?? 'anonymous';
  const capabilities = useQuery({
    ...maintenanceCapabilitiesOptions(account),
    enabled: enabled && !isPending,
    select: (data) => !user && !data.allowAnonymous ? { ...data, canCreate: false, canManage: false } : data,
  });
  return { account, authPending: isPending, capabilities };
}

export function maintenanceRecordOptions (id) {
  return queryOptions({
    queryKey: ['maintenance-record', id],
    queryFn: ({ signal }) => Api.maintenance.get(id, signal).then(({ data }) => data),
    retry: false,
  });
}

export function maintenanceHistoryOptions (plotId) {
  return infiniteQueryOptions({
    queryKey: ['maintenance', plotId],
    initialPageParam: 0,
    queryFn: async ({ signal, pageParam }) => {
      const { data, headers } = await Api.maintenance.index({ plotId, offset: pageParam, pageSize: 20 }, signal);
      return { records: data, nextOffset: headers?.['x-next-offset'] };
    },
    getNextPageParam: page => page.nextOffset,
  });
}

export function withoutMaintenanceRecord (history, id) {
  return history && {
    ...history,
    pages: history.pages.map(page => ({
      ...page,
      records: page.records.filter(record => record.id !== id),
    })),
  };
}
