import { Anchor, Group, Loader, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import AdminQueryStatus from 'src/Admin/AdminQueryStatus';
import OffsetPagination from 'src/Admin/OffsetPagination';
import VisitorReportCard from './VisitorReportCard';
import { adminVisitorReportsOptions } from './visitor-report-queries';

export default function VisitorReportsQueue ({ status = 'pending', page = 1, getHref }) {
  const query = useQuery(adminVisitorReportsOptions({ status, page }));
  const reports = query.data?.reports;
  const accessDenied = query.error?.status === 401 || query.error?.status === 403;

  return (
    <>
      <AdminQueryStatus
        query={query}
        message={accessDenied ? 'You do not have access to view visitor reports.' : 'Unable to load visitor reports.'}
      />
      {!query.isError && (
        <>
          {query.isLoading && (
            <Group justify='center' py='lg'>
              <Loader aria-label='Loading visitor reports' />
            </Group>
          )}
          {reports?.length === 0 && (
            page > 1 && getHref
              ? (
                <Group gap='xs'>
                  <Text>No visitor reports on this page.</Text>
                  <Anchor component={Link} to={getHref(1)} fw={600} underline='always'>Go to page 1</Anchor>
                </Group>
                )
              : (
                <Text c='dimmed'>
                  {status === 'pending'
                    ? 'No visitor reports waiting for review.'
                    : status === 'followup'
                      ? 'No visitor reports marked for follow-up.'
                      : 'No handled visitor reports yet.'}
                </Text>
                )
          )}
          {reports?.length > 0 && (
            <Stack gap='md'>
              {reports.map((report) => (
                <VisitorReportCard key={report.id} report={report} />
              ))}
            </Stack>
          )}
          {getHref && (
            <OffsetPagination
              page={page}
              hasMore={query.data?.hasMore}
              getHref={getHref}
            />
          )}
        </>
      )}
    </>
  );
}
