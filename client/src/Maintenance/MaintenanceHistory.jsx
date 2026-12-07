import { useState } from 'react';
import { Alert, Badge, Button, Group, Image, Loader, Stack, Text } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { Link } from 'react-router';
import { useInfiniteQuery, useIsMutating } from '@tanstack/react-query';
import Api from '../Api';
import { useExploreLinkOptions } from '../explore';
import { publicPlotPath } from '../plots';
import { formatVisitDate } from '../visit-date';
import DeleteMaintenanceUpdate from './DeleteMaintenanceUpdate';
import { draftKey, readMaintenanceDraft, readMaintenanceEditDrafts } from './maintenance-draft';
import { useMaintenanceCapabilities } from './maintenance-queries';

function HistoryPhoto ({ url, number }) {
  const [failedUrl, setFailedUrl] = useState();
  if (!url || url === failedUrl) {
    return <Text className='garden-history-photo-unavailable' size='sm'>Photo unavailable</Text>;
  }
  return (
    <a href={url} target='_blank' rel='noopener noreferrer' aria-label={`Open visit photo ${number}`}>
      <Image src={url} alt={`Visit photo ${number}`} loading='lazy' onError={() => setFailedUrl(url)} />
    </a>
  );
}

export function MaintenanceActions ({ plot, onOpen }) {
  const exploreLink = useExploreLinkOptions();
  const mounted = useMounted();
  const { account, capabilities: access, authPending } = useMaintenanceCapabilities();
  const capabilities = authPending ? undefined : access.data;
  const eligible = ['potential', 'preparing', 'active', 'paused'].includes(plot.stage);
  const storageKey = draftKey(account, plot.id);
  // A save can clear the stored draft after the composer has closed.
  const saving = useIsMutating({ mutationKey: ['maintenance-save', storageKey], exact: true }) > 0;
  const resumeCreate = mounted && capabilities?.canCreate && readMaintenanceDraft(storageKey);
  if (!capabilities?.canCreate || (!eligible && !resumeCreate)) return null;
  const updatePath = `${publicPlotPath(plot.id)}/updates`;
  return (
    <Group className='garden-detail-actions' gap='xs' aria-busy={saving || undefined}>
      {eligible && <Button component={Link} to={`${updatePath}/new?quick=photo`} {...exploreLink} variant='default' onClick={onOpen}>Photo update</Button>}
      <Button component={Link} to={`${updatePath}/new`} {...exploreLink} onClick={onOpen}>{resumeCreate ? 'Resume update draft' : 'Add an update'}</Button>
    </Group>
  );
}

export default function MaintenanceHistory ({ plot }) {
  const exploreLink = useExploreLinkOptions();
  const mounted = useMounted();
  const { account, capabilities: access, authPending } = useMaintenanceCapabilities();
  const capabilities = authPending ? undefined : access.data;
  const query = useInfiniteQuery({
    queryKey: ['maintenance', plot.id],
    queryFn: ({ signal, pageParam }) => Api.maintenance.index({ plotId: plot.id, offset: pageParam, pageSize: 20 }, signal),
    initialPageParam: 0,
    getNextPageParam: (response) => response.headers['x-next-offset'] ?? undefined,
  });
  const records = query.data?.pages.flatMap(({ data }) => data) ?? [];
  const updatePath = `${publicPlotPath(plot.id)}/updates`;
  const editDrafts = mounted && capabilities?.canManage ? readMaintenanceEditDrafts(account, plot.id) : [];
  return (
    <Stack className='garden-history' gap={0}>
      {editDrafts.filter(({ recordId }) => !records.some(({ id }) => id === recordId)).map(({ recordId, date }) => (
        <Button key={recordId} component={Link} to={`${updatePath}/${encodeURIComponent(recordId)}/edit`} {...exploreLink} variant='light'>
          Resume edit draft · {formatVisitDate(date)}
        </Button>
      ))}
      <Text size='sm' c='dimmed' className='garden-history-caption'>Visit records describe past events. Garden care summaries and the current plant list are managed separately.</Text>
      {query.isPending && <Loader aria-label='Loading updates' />}
      {(query.isLoadingError || query.isRefetchError) && (
        <Alert color='red' role='alert'>
          {query.isRefetchError ? 'Unable to refresh updates.' : 'Unable to load updates.'}
          <Button variant='subtle' disabled={query.isFetching} onClick={() => query.refetch()}>Try again</Button>
        </Alert>
      )}
      {query.isSuccess && !records.length && <Text className='garden-history-caption'>No updates recorded yet.</Text>}
      {records.map((record) => (
        <article key={record.id} className='garden-history-entry'>
          <Stack gap='xs'>
            <Group justify='space-between'>
              <Text component={record.date ? 'time' : 'p'} dateTime={record.date ?? undefined} fw={700}>{formatVisitDate(record.date)}</Text>
              {record.editedAt && <Badge variant='light'>Edited</Badge>}
            </Group>
            <Text size='sm' c='dimmed'>{record.credit}</Text>
            {!!record.activity.length && <Text>{record.activity.join(', ')}</Text>}
            {!!record.observations.length && <Text>Observed: {record.observations.join(', ')}</Text>}
            {record.notes && <Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{record.notes}</Text>}
            {record.planting && <Text size='sm'>{record.planting}</Text>}
            {record.plants.map((plant) => <Text key={plant.id} size='sm'>{plant.quantity == null ? '' : `${plant.quantity} × `}{plant.name || 'Plant name not recorded'}</Text>)}
            {!!record.photos.length && (
              <div className='garden-history-photos'>
                {record.photos.map((photo, index) => <HistoryPhoto key={photo.id} url={photo.url} number={index + 1} />)}
              </div>
            )}
            {capabilities?.canManage && <Group><Button component={Link} variant='subtle' to={`${updatePath}/${record.id}/edit`} {...exploreLink}>{editDrafts.some(({ recordId }) => recordId === record.id) ? 'Resume edit draft' : 'Edit update'}</Button><DeleteMaintenanceUpdate record={record} plotId={plot.id} /></Group>}
            <Text size='xs' c='dimmed'>Recorded <time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString()}</time></Text>
          </Stack>
        </article>
      ))}
      {query.isFetchNextPageError && <Alert color='red' role='alert'>Unable to load more updates.</Alert>}
      {query.hasNextPage && (
        <Button variant='light' disabled={query.isFetching} loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
          {query.isFetchNextPageError ? 'Try again' : 'Load more updates'}
        </Button>
      )}
    </Stack>
  );
}
