import { Alert, Anchor, Badge, Box, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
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

export default function VisitorReportCard ({ report }) {
  const mounted = useMounted();
  const client = useQueryClient();
  const gardenPath = publicPlotPath(report.plotId);
  const gardenName = report.plotName?.trim() || 'Pocket garden';
  const relativeObserved = formatRelativeDate(report.observedDate, todayInPacific());

  const mutation = useMutation({
    onMutate: () => accountSignal(client),
    mutationFn: () => Api.adminVisitorReports.markHandled(report.id),
    onSuccess: (_response, _variables, signal) => {
      if (!signal.aborted) {
        client.invalidateQueries({ queryKey: adminVisitorReportsKey });
      }
    },
    onError: (error, _variables, signal) => {
      if (!signal.aborted && (error?.status === 401 || error?.status === 403)) {
        client.removeQueries({ queryKey: adminVisitorReportsKey, type: 'inactive' });
        client.resetQueries({ queryKey: adminVisitorReportsKey });
      }
    },
  });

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
          </Box>
          <Group gap='xs'>
            {report.isSensitive && <Badge variant='light' color='orange'>Sensitive</Badge>}
            {report.plotStage === 'archived' && <Badge variant='light'>Archived</Badge>}
            {report.status === 'handled' && <Badge variant='light' color='leaf'>Handled</Badge>}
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

        {mounted && (
          <Text size='xs' c='dimmed'>
            Reported <time dateTime={report.createdAt}>{new Date(report.createdAt).toLocaleString()}</time>
          </Text>
        )}

        {report.status === 'handled' && (
          <Text size='sm' c='dimmed'>
            Handled by {report.handledBy?.displayName || 'Staff'}
            {mounted && report.handledAt && (
              <> · <time dateTime={report.handledAt}>{new Date(report.handledAt).toLocaleString()}</time></>
            )}
          </Text>
        )}

        {mutation.isError && (
          <Alert color='red' role='alert'>
            {errorMessage(mutation.error, 'Unable to mark this report as handled. Please try again.')}
          </Alert>
        )}

        <Group gap='xs' pt={4}>
          {report.status === 'pending' && (
            <Button size='sm' loading={mutation.isPending} onClick={() => mutation.mutate()}>
              Mark as handled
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
