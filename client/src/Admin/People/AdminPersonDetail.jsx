import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { Alert, Anchor, Button, Container, Group, Loader, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import AdminQueryStatus from 'src/Admin/AdminQueryStatus';
import { participationOptions, personQueryOptions } from './people-queries';
import OffsetPagination from 'src/Admin/OffsetPagination';
import { parsePageParam } from 'src/Admin/admin-pagination';

function AdminPersonDetail () {
  useHead({ title: 'Person Detail' });
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { state: locationState } = useLocation();
  const peopleListState = locationState?.peopleListQueryString
    ? { peopleListQueryString: locationState.peopleListQueryString }
    : undefined;
  const backToPeople = {
    pathname: '/admin/people',
    search: locationState?.peopleListQueryString ?? '',
  };
  const historyPage = parsePageParam(searchParams);
  const personQuery = useQuery(personQueryOptions(id));
  const history = useQuery(participationOptions(id, historyPage));
  const maintenanceRecords = history.isError ? undefined : history.data;
  const person = personQuery.data;

  if (personQuery.isLoading) {
    return <Container><Loader /></Container>;
  }

  if (!person || personQuery.isError) {
    return (
      <Container>
        <AdminQueryStatus query={personQuery} message='Unable to load person.' />
        <Anchor component={Link} to={backToPeople}>Back to People</Anchor>
      </Container>
    );
  }

  return (
    <Container>
      <Anchor component={Link} to={backToPeople}>Back to People</Anchor>
      <Group justify='space-between' mb='md'>
        <Title>{[person.firstName?.trim(), person.lastName?.trim()].filter(Boolean).join(' ') || 'Unnamed Person'}</Title>
        <Button component={Link} to='edit' state={peopleListState}>
          Edit Person
        </Button>
      </Group>
      {locationState?.inviteError
        ? (
          <Alert color='red' role='alert' mb='md'>Person saved. {locationState.inviteError}</Alert>
          )
        : locationState?.personSaved && (
          <Text role='status' mb='md'>{locationState.inviteSent ? 'Person saved and invitation sent.' : 'Person saved.'}</Text>
        )}
      <Text>Email: {person.email || 'Not provided'}</Text>
      <Text>Phone: {person.phone || 'Not provided'}</Text>
      <Text>ZIP code: {person.homeZipCode || 'Not provided'}</Text>
      <Text>Areas usually around: {person.participationAreas || 'Not provided'}</Text>

      <Title order={2} mt='lg' mb='sm'>Account</Title>
      {person.account && (
        <Group>
          <Text>Linked account: {person.account.email}</Text>
          <Anchor component={Link} to={`/admin/users/${person.account.id}`}>View Account</Anchor>
        </Group>
      )}
      {!person.account && person.pendingInvite && (
        <Group>
          <Text>
            Invitation pending for {person.pendingInvite.email}
            {person.pendingInvite.intendedRole === 'admin' && ' (Intended access: Staff/Admin)'}
          </Text>
          <Anchor component={Link} to='/admin/invites'>Manage Invites</Anchor>
        </Group>
      )}
      {!person.account && !person.pendingInvite && (
        <Group>
          <Text>No linked account.</Text>
          <Button
            component={Link}
            to={`/admin/invites/new?personId=${encodeURIComponent(person.id)}`}
            state={locationState?.inviteDraft}
            variant='default'
          >
            Invite to create account
          </Button>
        </Group>
      )}

      <Title order={2} mt='lg' mb='sm'>Assigned Plots</Title>

      <Table.ScrollContainer>
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Name</Table.Th>
              <Table.Th>Address</Table.Th>
              <Table.Th>Stage</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {person.assignedPlots.length === 0 &&
              <Table.Tr>
                <Table.Td colSpan={3}>
                  No assigned plots.
                </Table.Td>
              </Table.Tr>}
            {person.assignedPlots.map((plot) => (
              <Table.Tr key={plot.id}>
                <Table.Td>{plot.name || 'Unnamed Plot'}</Table.Td>
                <Table.Td>{plot.streetAddress || 'Not provided'}</Table.Td>
                <Table.Td>{plot.stage || 'Not provided'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <Title order={2} mt='lg' mb='sm'>Participation History</Title>

      {history.isLoading && <Loader />}
      <AdminQueryStatus query={history} message='Unable to load participation history.' />

      {maintenanceRecords && (
        <Table.ScrollContainer>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Date</Table.Th>
                <Table.Th>Plot</Table.Th>
                <Table.Th>Activity</Table.Th>
                <Table.Th>Notes</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {!history.isPlaceholderData && maintenanceRecords.records.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={4}>
                    No participation history.
                  </Table.Td>
                </Table.Tr>
              )}
              {maintenanceRecords.records.map((record) => (
                <Table.Tr key={record.id}>
                  <Table.Td>{record.date || 'Not provided'}</Table.Td>
                  <Table.Td>{record.plotName || record.plotStreetAddress || 'Not provided'}</Table.Td>
                  <Table.Td>{record.activity.length ? record.activity.join(', ') : 'Not provided'}</Table.Td>
                  <Table.Td>{record.notes || 'Not provided'}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <OffsetPagination
        page={historyPage}
        hasMore={!history.isPlaceholderData && Boolean(maintenanceRecords?.hasMore)}
        getHref={(targetPage) => `?page=${targetPage}`}
        linkState={peopleListState}
      />
    </Container>
  );
}

export default AdminPersonDetail;
