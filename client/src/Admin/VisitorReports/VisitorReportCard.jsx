import { Alert, Anchor, Badge, Box, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';

import { GardenId } from 'components/GardenIdentity';
import Api from 'src/Api';
import { errorMessage } from 'src/api-error';
import { accountSignal } from 'src/auth-session';
import { publicPlotPath } from 'src/plots';
import { formatRelativeDate, formatVisitDate, todayInPacific } from 'src/visit-date';
import { adminVisitorReportsKey } from './visitor-report-queries';
import classes from './VisitorReportCard.module.css';

const STATUS_BADGE = {
  followup: { color: 'blue', label: 'Needs follow-up' },
  done: { color: 'leaf', label: 'Done' },
  dismissed: { color: 'gray', label: 'Dismissed' },
};

const STATUS_ATTRIBUTION = {
  followup: 'Flagged for follow-up by',
  done: 'Marked done by',
  dismissed: 'Dismissed by',
};

export default function VisitorReportCard ({ report }) {
  const client = useQueryClient();
  const gardenPath = publicPlotPath(report.plotId);
  const gardenName = report.plotName?.trim() || 'Pocket garden';
  const relativeObserved = formatRelativeDate(report.observedDate, todayInPacific());
  const statusBadge = STATUS_BADGE[report.status];
  const attributionLabel = STATUS_ATTRIBUTION[report.status];
  const canResolve = report.status === 'pending' || report.status === 'followup';

  const mutation = useMutation({
    mutationFn: ({ status, signal }) => Api.adminVisitorReports.updateStatus(report.id, status, signal),
    onSuccess: (_response, { signal }) => {
      if (!signal.aborted) {
        return client.invalidateQueries({ queryKey: adminVisitorReportsKey });
      }
    },
    onError: (error, { signal }) => {
      if (!signal.aborted && (error?.status === 401 || error?.status === 403)) {
        client.removeQueries({ queryKey: adminVisitorReportsKey, type: 'inactive' });
        client.resetQueries({ queryKey: adminVisitorReportsKey });
      }
    },
  });

  const setStatus = (status) => mutation.mutate({ status, signal: accountSignal(client) });

  return (
    <Paper component='article' withBorder radius='lg' p='md'>
      <Stack gap='xs'>
        <Group justify='space-between' align='flex-start' gap='xs'>
          <Box miw={0}>
            <Group gap='xs' wrap='wrap'>
              <Anchor component={Link} to={gardenPath} fw={700} underline='always'>
                {gardenName}
              </Anchor>
              <GardenId component='span'>{report.plotDisplayId}</GardenId>
            </Group>
            {report.plotStreetAddress && (
              <Text size='sm' c='dimmed'>{report.plotStreetAddress}</Text>
            )}
            {report.plotUncertain && (
              <Text size='sm' c='dimmed'>Visitor wasn’t sure which garden near this location</Text>
            )}
          </Box>
          <Group gap='xs'>
            {report.plotUncertain && <Badge variant='light' color='yellow'>Unsure which garden</Badge>}
            {report.isSensitive && <Badge variant='light' color='orange'>Sensitive</Badge>}
            {report.plotStage === 'archived' && <Badge variant='light'>Archived</Badge>}
            {statusBadge && <Badge variant='light' color={statusBadge.color}>{statusBadge.label}</Badge>}
          </Group>
        </Group>

        <Text size='sm' c='dimmed'>
          Seen{' '}
          <time dateTime={report.observedDate}>
            {relativeObserved && <><strong>{relativeObserved}</strong> · </>}
            {formatVisitDate(report.observedDate)}
          </time>
        </Text>

        {report.plantId && (
          <Text size='sm'>
            About plant:{' '}
            <Anchor
              component={Link}
              to={`${gardenPath}/plants/${encodeURIComponent(report.plantId)}`}
              underline='always'
            >
              {report.plantName || 'Plant name not recorded'}
            </Anchor>
          </Text>
        )}

        {!!report.observations.length && (
          <Text>Observed: {report.observations.join(', ')}</Text>
        )}
        {report.notes && <Text className={classes.notes}>{report.notes}</Text>}
        {report.reporterContact && (
          <Text size='sm' className={classes.notes}>
            <strong>Follow-up contact:</strong> {report.reporterContact}
          </Text>
        )}

        <Text size='xs' c='dimmed'>
          Reported <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString()}</time>
        </Text>

        {attributionLabel && (
          <Text size='sm' c='dimmed'>
            {attributionLabel} {report.handledBy?.displayName || 'Staff'}
            {report.handledAt && (
              <> · <time dateTime={report.handledAt}>{new Date(report.handledAt).toLocaleString()}</time></>
            )}
          </Text>
        )}

        {mutation.isError && (
          <Alert color='red' role='alert'>
            {errorMessage(mutation.error, 'Unable to update this report. Please try again.')}
          </Alert>
        )}

        <Group gap='xs' pt={4}>
          {canResolve && (
            <Button
              size='sm'
              loading={mutation.isPending && mutation.variables?.status === 'done'}
              disabled={mutation.isPending && mutation.variables?.status !== 'done'}
              onClick={() => setStatus('done')}
            >
              Mark as done
            </Button>
          )}
          {report.status === 'pending' && (
            <Button
              size='sm'
              variant='light'
              loading={mutation.isPending && mutation.variables?.status === 'followup'}
              disabled={mutation.isPending && mutation.variables?.status !== 'followup'}
              onClick={() => setStatus('followup')}
            >
              Needs follow-up
            </Button>
          )}
          {canResolve && (
            <Button
              size='sm'
              variant='subtle'
              loading={mutation.isPending && mutation.variables?.status === 'dismissed'}
              disabled={mutation.isPending && mutation.variables?.status !== 'dismissed'}
              onClick={() => setStatus('dismissed')}
            >
              Dismiss
            </Button>
          )}
          <Button component={Link} to={gardenPath} variant='default' size='sm'>
            Open garden
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
