import { Box, Container, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { useHead } from '@unhead/react';
import { useSearchParams } from 'react-router';

import { parsePageParam } from 'src/Admin/admin-pagination';
import VisitorReportsQueue from './VisitorReportsQueue';

const STATUS_TABS = [
  { label: 'Pending', value: 'pending' },
  { label: 'Follow-up', value: 'followup' },
  { label: 'Handled', value: 'handled' },
];

export default function AdminVisitorReportsList () {
  useHead({ title: 'Visitor Reports' });
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedStatus = searchParams.get('status');
  const status = STATUS_TABS.some(tab => tab.value === requestedStatus) ? requestedStatus : 'pending';
  const page = parsePageParam(searchParams);

  function getHref (targetPage) {
    const params = new URLSearchParams();
    if (status !== 'pending') params.set('status', status);
    if (targetPage > 1) params.set('page', targetPage);
    return params.size ? `?${params}` : '/admin/visitor-reports';
  }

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
          data={STATUS_TABS}
        />
        <VisitorReportsQueue status={status} page={page} getHref={getHref} />
      </Stack>
    </Container>
  );
}
