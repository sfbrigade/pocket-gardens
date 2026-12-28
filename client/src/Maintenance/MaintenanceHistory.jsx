import { useState } from 'react';
import { Alert, AspectRatio, Badge, Button, Center, Group, Image, Loader, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { Link } from 'react-router';
import { useIsMutating } from '@tanstack/react-query';
import { useAuthContext } from 'src/AuthContext';
import { isActiveAdmin } from 'src/auth-session';
import { visitPhotos } from 'src/Plots/garden-photos';
import { photoVariantUrl } from 'src/photo-url';
import { plotStageLabel, publicPlotPath } from 'src/plots';
import { formatRelativeDate, formatVisitDate } from 'src/visit-date';
import { OBSERVATION_ELIGIBLE_STAGES, readVisitorReportDraft, visitorReportDraftKey } from 'src/VisitorReports/visitor-report-draft';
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
        <Image src={photoVariantUrl(url, 640)} alt={`Visit photo ${number}`} loading='lazy' decoding='async' radius='md' bg='var(--garden-tint)' onError={() => setFailedUrl(url)} />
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

function HistoryContent ({ record, onOpenPhoto, isStaff }) {
  if (record.kind === 'stageChange') {
    return (
      <>
        <Text fw={600}>{plotStageLabel(record.fromStage)} → {plotStageLabel(record.toStage)}</Text>
        {record.note && <Text className={classes.notes}>{record.note}</Text>}
        {isStaff && record.staffPauseReason && (
          <Alert color='orange' title='Staff only · Reason for pause'>
            <Text className={classes.notes}>{record.staffPauseReason}</Text>
          </Alert>
        )}
      </>
    );
  }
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
          {visitPhotos(record).map(photo => <HistoryPhoto key={photo.key} photo={photo} onOpenPhoto={onOpenPhoto} />)}
        </SimpleGrid>
      )}
    </>
  );
}

export function MaintenanceActions ({ plot, plantId = null, account, capabilities, formLink, inline = false }) {
  const mounted = useMounted();
  const eligible = OBSERVATION_ELIGIBLE_STAGES.includes(plot.stage);
  const canCreate = capabilities?.canCreate;
  const storageKey = canCreate ? draftKey(account, plot.id) : visitorReportDraftKey(account, plot.id, plantId);
  const mutationKey = [canCreate ? 'maintenance-save' : 'visitor-report-save', storageKey];
  // A save can clear the stored draft after the composer has closed.
  const saving = useIsMutating({ mutationKey, exact: true }) > 0;
  if (canCreate) {
    const resumeCreate = mounted && readMaintenanceDraft(storageKey);
    if (!eligible && !resumeCreate?.attempt) return null;
    const updatePath = `${publicPlotPath(plot.id)}/updates`;
    return (
      <Group className={inline ? undefined : classes.detailActions} gap='xs' aria-busy={saving || undefined}>
        {eligible && <Button component={Link} to={`${updatePath}/new?quick=photo`} {...formLink} data-garden-action='photo' variant='default'>Photo update</Button>}
        <Button component={Link} to={`${updatePath}/new`} {...formLink} data-garden-action='update'>{!eligible ? 'Check previous save' : resumeCreate ? 'Resume update draft' : 'Add an update'}</Button>
      </Group>
    );
  }
  if (account === 'anonymous' && capabilities && eligible) {
    const resumeReport = mounted && readVisitorReportDraft(storageKey);
    const reportPath = `${publicPlotPath(plot.id)}/report${plantId ? `?plantId=${encodeURIComponent(plantId)}` : ''}`;
    return (
      <Group className={inline ? undefined : classes.detailActions} gap='xs' aria-busy={saving || undefined}>
        <Button component={Link} to={reportPath} {...formLink} data-garden-action='report'>
          {resumeReport ? 'Resume observation draft' : 'Report an observation'}
        </Button>
      </Group>
    );
  }
  return null;
}

export default function MaintenanceHistory ({ plot, query, viewerKey, capabilities, formLink, onOpenPhoto }) {
  const mounted = useMounted();
  const updatePath = `${publicPlotPath(plot.id)}/updates`;
  const { user } = useAuthContext();
  const records = query.data ?? [];
  const archived = plot.stage === 'archived';
  const editDrafts = mounted && capabilities?.canManage ? readMaintenanceEditDrafts(viewerKey, plot.id) : [];
  return (
    <Stack gap={0}>
      {editDrafts.filter(({ recordId, attempted }) => archived ? attempted : !records.some(entry => entry.kind === 'visit' && entry.id === recordId)).map(({ recordId, date }) => (
        <Button key={recordId} component={Link} to={`${updatePath}/${encodeURIComponent(recordId)}/edit`} {...formLink} data-garden-action={recordId} variant='light'>
          {archived ? 'Check previous save' : 'Resume edit draft'} · {formatVisitDate(date)}
        </Button>
      ))}
      <Text size='sm' c='dimmed' className={classes.historyCaption}>History includes visits and garden stage changes. Garden care summaries and the current plant list are managed separately.</Text>
      {query.isPending && <Center><Loader aria-label='Loading updates' /></Center>}
      {(query.isLoadingError || query.isRefetchError) && (
        <Alert color='red' role='alert'>
          {query.isRefetchError ? 'Unable to refresh updates.' : 'Unable to load updates.'}
          <Button variant='subtle' disabled={query.isFetching} onClick={() => query.refetch()}>Try again</Button>
        </Alert>
      )}
      {query.isSuccess && !records.length && <Text className={classes.historyCaption}>No updates recorded yet.</Text>}
      {records.map((record) => (
        <article key={`${record.kind}:${record.id}`} className={classes.historyEntry}>
          <Stack gap='xs'>
            <Group gap='xs'>
              <Text fw={600}>{record.credit}</Text>
              {roleLabels[record.authorRole] && <Badge bg='var(--garden-accent-soft)' c='var(--garden-accent-deep)'>{roleLabels[record.authorRole]}</Badge>}
              {record.editedAt && <Badge variant='light'>Edited</Badge>}
              {record.staffOnly && <Badge variant='light' color='orange'>Staff only</Badge>}
            </Group>
            <VisitDate date={record.date} today={capabilities?.today} />
            <HistoryContent isStaff={isActiveAdmin(user)} record={record} onOpenPhoto={onOpenPhoto} />
            {!archived && record.kind === 'visit' && capabilities?.canManage && !record.publicSummary && <Group><Button component={Link} variant='subtle' to={`${updatePath}/${record.id}/edit`} {...formLink} data-garden-action={record.id}>{editDrafts.some(({ recordId }) => recordId === record.id) ? 'Resume edit draft' : 'Edit update'}</Button><DeleteMaintenanceUpdate record={record} plotId={plot.id} /></Group>}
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
