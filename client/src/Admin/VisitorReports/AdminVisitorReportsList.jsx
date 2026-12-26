import { Box, Container, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { useHead } from '@unhead/react';
import { useSearchParams } from 'react-router';

import { parsePageParam } from 'src/Admin/admin-pagination';
import VisitorReportsQueue from './VisitorReportsQueue';

function parseStatusParam (searchParams) {
  return searchParams.get('status') === 'handled' ? 'handled' : 'pending';
}

function visitorReportsHref (status, page) {
  const params = new URLSearchParams();
  if (status === 'handled') params.set('status', 'handled');
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `?${search}` : '';
}

export default function AdminVisitorReportsList () {
  useHead({ title: 'Visitor Reports' });
  const [searchParams, setSearchParams] = useSearchParams();
  const status = parseStatusParam(searchParams);
  const page = parsePageParam(searchParams);

  function selectStatus (nextStatus) {
    const params = {};
    if (nextStatus === 'handled') params.status = 'handled';
    setSearchParams(params);
  }

  return (
    <Container size='sm' pb='xl'>
      <Stack gap='md'>
        <Box>
          <Title mb={4}>Visitor reports</Title>
          <Text size='sm' c='dimmed'>
            Observations sent in by visitors without signing in. None of these change a garden automatically.
          </Text>
        </Box>
        <SegmentedControl
          aria-label='Filter visitor reports'
          value={status}
          onChange={selectStatus}
          data={[
            { label: 'Pending', value: 'pending' },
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
