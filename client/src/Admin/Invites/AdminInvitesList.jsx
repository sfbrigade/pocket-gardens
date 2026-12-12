import { Link, useLocation, useSearchParams } from 'react-router';
import { Alert, Anchor, Button, Container, Group, Loader, Table, Text, Title } from '@mantine/core';
import { modals } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from 'src/Api';
import Pagination from 'components/Pagination';
import { parsePageParam } from '../admin-pagination';

function confirmInviteAction (action, invite, onConfirm) {
  const name = [invite.firstName, invite.lastName].filter(Boolean).join(' ');
  const nameAndEmail = `${name} <${invite.email}>`.trim();
  modals.openConfirmModal({
    title: 'Are you sure?',
    centered: true,
    children: (
      <Text>Are you sure you wish to <b>{action}</b> the invite to<br /><b>{nameAndEmail}?</b></Text>
    ),
    labels: {
      confirm: 'Yes',
      cancel: 'No',
    },
    onConfirm,
  });
}

function AdminInvitesList () {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const { state } = useLocation();
  const page = parsePageParam(searchParams);

  const { data: results, isPending } = useQuery({
    queryKey: ['invites', page],
    queryFn: async () => {
      const response = await Api.invites.index(page);
      return {
        invites: response.data,
        lastPage: Api.calculateLastPage(response, page),
      };
    },
  });
  const invites = results?.invites;

  const inviteActionMutation = useMutation({
    mutationFn: ({ action, invite }) => Api.invites[action](invite.id),
    onSuccess: (_response, { action, invite }) => {
      queryClient.invalidateQueries({ queryKey: ['invites'] });
      if (action === 'revoke' && invite.personId) {
        queryClient.invalidateQueries({ queryKey: ['people'] });
      }
    },
  });

  const actionError = inviteActionMutation.isError
    ? `Unable to ${inviteActionMutation.variables.action} invite.`
    : null;

  return (
    <>
      <Head>
        <title>Manage Invites</title>
      </Head>
      <Container>
        <Title mb='md'>Manage Invites</Title>
        {state?.flash && <Alert mb='md'>{state.flash}</Alert>}
        {actionError && <Alert color='red' role='alert' mb='md'>{actionError}</Alert>}
        <Group mb='lg'>
          <Button component={Link} to='new'>
            Invite a new User
          </Button>
        </Group>
        <Title order={2}>Invites</Title>
        <Table.ScrollContainer mb='lg'>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w='15%'>First name</Table.Th>
                <Table.Th w='15%'>Last name</Table.Th>
                <Table.Th w='20%'>Email</Table.Th>
                <Table.Th w='20%'>Invited on</Table.Th>
                <Table.Th w='30%'>Actions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isPending && (
                <Table.Tr>
                  <Table.Td colSpan={5}>
                    <Group justify='center' py='lg'><Loader /></Group>
                  </Table.Td>
                </Table.Tr>
              )}
              {!isPending && invites?.map((invite) => (
                <Table.Tr key={invite.id}>
                  <Table.Td>{invite.firstName}</Table.Td>
                  <Table.Td>{invite.lastName}</Table.Td>
                  <Table.Td>
                    <Anchor href={`mailto:${invite.email}`}>{invite.email}</Anchor>
                  </Table.Td>
                  <Table.Td>{new Date(invite.updatedAt).toLocaleDateString()}</Table.Td>
                  <Table.Td>
                    <Anchor
                      component='button'
                      type='button'
                      disabled={inviteActionMutation.isPending}
                      onClick={() => confirmInviteAction('resend', invite, () => inviteActionMutation.mutate({ action: 'resend', invite }))}
                    >
                      Resend&nbsp;Invite
                    </Anchor>
                    &nbsp;|&nbsp;
                    <Anchor
                      component='button'
                      type='button'
                      disabled={inviteActionMutation.isPending}
                      onClick={() => confirmInviteAction('revoke', invite, () => inviteActionMutation.mutate({ action: 'revoke', invite }))}
                    >
                      Revoke&nbsp;Invite
                    </Anchor>
                    {invite.personId && (
                      <>
                        &nbsp;|&nbsp;
                        <Anchor component={Link} to={`/admin/people/${invite.personId}`}>
                          View&nbsp;Person
                        </Anchor>
                      </>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {results && <Pagination page={page} lastPage={results.lastPage} />}
        </Table.ScrollContainer>
      </Container>
    </>
  );
}
export default AdminInvitesList;
