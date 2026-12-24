import { useState } from 'react';
import { Alert, AspectRatio, Badge, Button, Center, Group, Image, Loader, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { Link } from 'react-router';
import { useInfiniteQuery, useIsMutating } from '@tanstack/react-query';
import { maintenanceHistoryOptions } from './maintenance-queries';
import { visitPhoto } from 'src/Plots/garden-photos';
import { publicPlotPath } from 'src/plots';
import { formatRelativeDate, formatVisitDate } from 'src/visit-date';
import DeleteMaintenanceUpdate from './DeleteMaintenanceUpdate';
import { draftKey, readMaintenanceDraft, readMaintenanceEditDrafts } from './maintenance-draft';
import classes from './MaintenanceHistory.module.css';

function HistoryPhoto ({ photo, onOpenPhoto }) {
  const { url, number, date } = photo;
  const [failedUrl, setFailedUrl] = useState();
  if (!url || url === failedUrl) {
    return (
      <AspectRatio ratio={4 / 3}>
        <Center bdrs='md' bg='var(--garden-tint)' p={8} ta='center'>
          <Text size='sm' c='dimmed'>Photo unavailable</Text>
        </Center>
      </AspectRatio>
    );
  }
  return (
    <UnstyledButton display='block' w='100%' aria-label={`View visit photo ${number}, ${formatVisitDate(date)}`} aria-haspopup='dialog' onClick={() => onOpenPhoto(photo)}>
      <AspectRatio component='span' display='block' ratio={4 / 3}>
        <Image src={url} alt={`Visit photo ${number}`} loading='lazy' radius='md' bg='var(--garden-tint)' onError={() => setFailedUrl(url)} />
      </AspectRatio>
    </UnstyledButton>
  );
}

const roleLabels = { staff: 'Staff', carer: 'Carer', community: 'Community' };

function VisitDate ({ date, today }) {
  const relative = formatRelativeDate(date, today);
  return (
    <Text component={date ? 'time' : 'p'} dateTime={date ?? undefined} size='sm' c='dimmed'>
      {relative && <><strong>{relative}</strong> · </>}{formatVisitDate(date)}
    </Text>
  );
}

function HistoryContent ({ record, onOpenPhoto }) {
  if (record.publicSummary) return <Text>{record.publicSummary}</Text>;
  return (
    <>
      {!!record.activity.length && <Text>{record.activity.join(', ')}</Text>}
      {!!record.observations.length && <Text>Observed: {record.observations.join(', ')}</Text>}
      {record.notes && <Text className={classes.notes}>{record.notes}</Text>}
      {record.planting && <Text size='sm'>{record.planting}</Text>}
      {record.plants.map((plant) => <Text key={plant.id} size='sm'>{plant.quantity == null ? '' : `${plant.quantity} × `}{plant.name || 'Plant name not recorded'}</Text>)}
      {!!record.photos.length && (
        <SimpleGrid cols={2} spacing={8}>
          {record.photos.map((photo, index) => <HistoryPhoto key={photo.id} photo={visitPhoto(record, photo, index)} onOpenPhoto={onOpenPhoto} />)}
        </SimpleGrid>
      )}
    </>
  );
}

export function MaintenanceActions ({ plot, account, capabilities, formLink }) {
  const mounted = useMounted();
  const eligible = ['potential', 'preparing', 'active', 'paused'].includes(plot.stage);
  const storageKey = draftKey(account, plot.id);
  // A save can clear the stored draft after the composer has closed.
  const saving = useIsMutating({ mutationKey: ['maintenance-save', storageKey], exact: true }) > 0;
  const resumeCreate = mounted && capabilities?.canCreate && readMaintenanceDraft(storageKey);
  if (!capabilities?.canCreate || (!eligible && !resumeCreate)) return null;
  const updatePath = `${publicPlotPath(plot.id)}/updates`;
  return (
    <Group className={classes.detailActions} gap='xs' aria-busy={saving || undefined}>
      {eligible && <Button component={Link} to={`${updatePath}/new?quick=photo`} {...formLink} data-garden-action='photo' variant='default'>Photo update</Button>}
      <Button component={Link} to={`${updatePath}/new`} {...formLink} data-garden-action='update'>{resumeCreate ? 'Resume update draft' : 'Add an update'}</Button>
    </Group>
  );
}

export default function MaintenanceHistory ({ plot, viewerKey, capabilities, formLink, onOpenPhoto }) {
  const mounted = useMounted();
  const query = useInfiniteQuery(maintenanceHistoryOptions(plot.id, viewerKey));
  const records = query.data?.pages.flatMap(page => page.records) ?? [];
  const updatePath = `${publicPlotPath(plot.id)}/updates`;
  const editDrafts = mounted && capabilities?.canManage ? readMaintenanceEditDrafts(viewerKey, plot.id) : [];
  return (
    <Stack gap={0}>
      {editDrafts.filter(({ recordId }) => !records.some(({ id }) => id === recordId)).map(({ recordId, date }) => (
        <Button key={recordId} component={Link} to={`${updatePath}/${encodeURIComponent(recordId)}/edit`} {...formLink} data-garden-action={recordId} variant='light'>
          Resume edit draft · {formatVisitDate(date)}
        </Button>
      ))}
      <Text size='sm' c='dimmed' className={classes.historyCaption}>Visit records describe past events. Garden care summaries and the current plant list are managed separately.</Text>
      {query.isPending && <Loader aria-label='Loading updates' />}
      {(query.isLoadingError || query.isRefetchError) && (
        <Alert color='red' role='alert'>
          {query.isRefetchError ? 'Unable to refresh updates.' : 'Unable to load updates.'}
          <Button variant='subtle' disabled={query.isFetching} onClick={() => query.refetch()}>Try again</Button>
        </Alert>
      )}
      {query.isSuccess && !records.length && <Text className={classes.historyCaption}>No updates recorded yet.</Text>}
      {records.map((record) => (
        <article key={record.id} className={classes.historyEntry}>
          <Stack gap='xs'>
            <Group gap='xs'>
              <Text fw={600}>{record.credit}</Text>
              {roleLabels[record.authorRole] && <Badge bg='var(--garden-accent-soft)' c='var(--garden-accent-deep)'>{roleLabels[record.authorRole]}</Badge>}
              {record.editedAt && <Badge variant='light'>Edited</Badge>}
              {record.staffOnly && <Badge variant='light' color='orange'>Staff only</Badge>}
            </Group>
            <VisitDate date={record.date} today={capabilities?.today} />
            <HistoryContent record={record} onOpenPhoto={onOpenPhoto} />
            {capabilities?.canManage && !record.publicSummary && <Group><Button component={Link} variant='subtle' to={`${updatePath}/${record.id}/edit`} {...formLink} data-garden-action={record.id}>{editDrafts.some(({ recordId }) => recordId === record.id) ? 'Resume edit draft' : 'Edit update'}</Button><DeleteMaintenanceUpdate record={record} plotId={plot.id} /></Group>}
            {mounted && <Text size='xs' c='dimmed'>Recorded <time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString()}</time></Text>}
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
