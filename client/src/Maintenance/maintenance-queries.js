import { infiniteQueryOptions, queryOptions, useQuery } from '@tanstack/react-query';
import Api from '../Api.js';
import { useAuthContext } from '../AuthContext.js';

export const maintenanceViewerKey = user => user ? `${user.id}:${Boolean(user.isAdmin)}` : 'anonymous';
export const maintenanceHistoryKey = plotId => ['maintenance', plotId];
export const maintenanceRecordKey = id => ['maintenance-record', id];

export function maintenanceCapabilitiesOptions (viewerKey) {
  return queryOptions({
    queryKey: ['maintenance-capabilities', viewerKey],
    queryFn: ({ signal }) => Api.maintenance.capabilities(signal).then(({ data }) => data),
  });
}

export function useMaintenanceCapabilities (enabled = true) {
  const { user, isPending } = useAuthContext();
  const account = user?.id ?? 'anonymous';
  const viewerKey = maintenanceViewerKey(user);
  const capabilities = useQuery({
    ...maintenanceCapabilitiesOptions(viewerKey),
    enabled: enabled && !isPending,
    select: (data) => !user ? { ...data, canManageSensitive: false, ...(!data.allowAnonymous && { canCreate: false, canManage: false }) } : data,
  });
  // The development bypass permits draft recovery even after an admin is demoted.
  const editAccount = capabilities.data?.canManageSensitive ? account : viewerKey;
  return { account, editAccount, viewerKey, authPending: isPending, capabilities };
}

export function maintenanceRecordOptions (id, viewerKey) {
  return queryOptions({
    queryKey: [...maintenanceRecordKey(id), viewerKey],
    queryFn: ({ signal }) => Api.maintenance.get(id, signal).then(({ data }) => data),
    retry: false,
  });
}

export function maintenanceHistoryOptions (plotId, viewerKey) {
  return infiniteQueryOptions({
    queryKey: [...maintenanceHistoryKey(plotId), viewerKey],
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
