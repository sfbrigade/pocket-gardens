import { Box, Container, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { useHead } from '@unhead/react';
import { useSearchParams } from 'react-router';

import { parsePageParam } from 'src/Admin/admin-pagination';
import VisitorReportsQueue from './VisitorReportsQueue';

const STATUS_TABS = ['pending', 'followup', 'handled'];

function parseStatusParam (searchParams) {
  const value = searchParams.get('status');
  return STATUS_TABS.includes(value) ? value : 'pending';
}

function visitorReportsHref (status, page) {
  const params = new URLSearchParams();
  if (status !== 'pending') params.set('status', status);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `?${search}` : '/admin/visitor-reports';
}

export default function AdminVisitorReportsList () {
  useHead({ title: 'Visitor Reports' });
  const [searchParams, setSearchParams] = useSearchParams();
  const status = parseStatusParam(searchParams);
  const page = parsePageParam(searchParams);

  return (
    <Container size='sm' pb='xl'>
      <Stack gap='md'>
        <Box>
          <Title mb={4}>Visitor reports</Title>
          <Text size='sm' c='dimmed'>
            These reports stay private to staff, even after you review them.
          </Text>
        </Box>
        <SegmentedControl
          aria-label='Filter visitor reports'
          value={status}
          onChange={next => setSearchParams(next === 'pending' ? {} : { status: next })}
          data={[
            { label: 'Pending', value: 'pending' },
            { label: 'Follow-up', value: 'followup' },
            { label: 'Handled', value: 'handled' },
          ]}
        />
        <VisitorReportsQueue
          status={status}
          page={page}
          getHref={(targetPage) => visitorReportsHref(status, targetPage)}
        />
      </Stack>
    </Container>
  );
}
