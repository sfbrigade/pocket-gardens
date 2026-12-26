import { infiniteQueryOptions, queryOptions, useQuery } from '@tanstack/react-query';
import Api from '../Api.js';
import { gardenCredentials, gardenResponse, maintenanceHistoryKey, plotDetailQueries, plotPhotosKey, plotPlantQueriesForPlot } from '../plots.js';
import { useAuthContext } from '../AuthContext.js';

export const maintenanceViewerKey = user => user ? `${user.id}:${Boolean(user.isAdmin)}` : 'anonymous';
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
    select: (data) => {
      if (user) return data;
      if (data.allowAnonymous) return { ...data, canManageSensitive: false };
      return { ...data, canCreate: false, canManage: false, canManageSensitive: false };
    },
  });
  return { account, viewerKey, authPending: isPending, capabilities };
}

export function maintenanceRecordOptions (id, viewerKey) {
  return queryOptions({
    queryKey: [...maintenanceRecordKey(id), viewerKey],
    queryFn: ({ signal }) => Api.maintenance.get(id, signal).then(({ data }) => data),
    retry: false,
  });
}

const historyRecords = data => data.pages.flatMap(page => page.records);

export function maintenanceHistoryOptions (plotId, viewerKey) {
  return infiniteQueryOptions({
    queryKey: [...maintenanceHistoryKey(plotId), viewerKey],
    initialPageParam: 0,
    select: historyRecords,
    queryFn: async context => {
      const request = Api.plots.history({ plotId, offset: context.pageParam, pageSize: 20 }, context.signal, gardenCredentials(viewerKey));
      const response = await gardenResponse(request, context);
      return { records: response?.data ?? [], nextOffset: response?.headers?.['x-next-offset'] };
    },
    getNextPageParam: page => page.nextOffset,
  });
}

export async function refreshMaintenance (client, plotId, { deletedId, editedVisit } = {}) {
  const history = { queryKey: maintenanceHistoryKey(plotId) };
  const gallery = { queryKey: plotPhotosKey(plotId) };
  const plants = plotPlantQueriesForPlot(plotId);
  // Invalidation alone can reuse an initial request started before the write.
  await Promise.all([client.cancelQueries(history), client.cancelQueries(gallery), client.cancelQueries(plants)]);

  if (deletedId || editedVisit) {
    // A refresh may fail offline. Remove withdrawn photos without copying private data between viewers.
    function prune (records) {
      if (deletedId) return records.filter(record => record.kind === 'stageChange' || record.id !== deletedId);
      return records.map(record => {
        if (record.kind === 'stageChange' || record.id !== editedVisit.id) return record;
        const photos = record.photos.filter(photo => editedVisit.photos.some(saved => saved.id === photo.id));
        return { ...record, photos };
      });
    }
    client.setQueriesData(history, data => data && {
      ...data,
      pages: data.pages.map(page => ({ ...page, records: prune(page.records) })),
    });
    client.setQueriesData(gallery, data => data && {
      visits: prune(data.visits).filter(visit => visit.photos.length),
    });
  }
  client.invalidateQueries(history);
  client.invalidateQueries(gallery);
  client.invalidateQueries(plotDetailQueries(plotId));
  client.invalidateQueries(plants);
}
