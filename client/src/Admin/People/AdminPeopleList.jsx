import { Link, useLocation, useSearchParams } from 'react-router';
import { Anchor, Button, Container, Group, Loader, Table, TextInput, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from 'src/Api';
import Pagination from 'components/Pagination';
import { parsePageParam } from '../admin-pagination';
import { useSearchDraft } from '../useSearchDraft';

function AdminPeopleList () {
  const [searchParams, setSearchParams] = useSearchParams();
  const { search: peopleListQueryString } = useLocation();

  const page = parsePageParam(searchParams);
  const search = searchParams.get('search') ?? '';
  const peopleListState = { peopleListQueryString };
  const { value: searchInput, setValue: setSearchInput, clearDraft } = useSearchDraft(search);

  const { data: results, isLoading } = useQuery({
    queryKey: ['people', page, search],
    queryFn: async () => {
      const response = await Api.people.index(page, search);
      return { people: response.data, lastPage: Api.calculateLastPage(response, page) };
    },
  });
  const people = results?.people;

  return (
    <>
      <Head>
        <title>Manage People</title>
      </Head>
      <Container>
        <Group justify='space-between' mb='md'>
          <Title>Manage People</Title>
          <Button component={Link} to='new' state={peopleListState}>Add Person</Button>
        </Group>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            clearDraft();
            setSearchParams({ search: searchInput, page: '1' });
          }}
        >
          <TextInput
            value={searchInput}
            onChange={(event) => setSearchInput(event.currentTarget.value)}
            label='Search people'
          />
          <Group>
            <Button type='submit'>Search</Button>
          </Group>
        </form>
        <Table.ScrollContainer>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Name</Table.Th>
                <Table.Th>Email</Table.Th>
                <Table.Th>Phone</Table.Th>
                <Table.Th>Account</Table.Th>
                <Table.Th>Actions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isLoading &&
                <Table.Tr>
                  <Table.Td colSpan={5}>
                    <Group justify='center' py='lg'><Loader /></Group>
                  </Table.Td>
                </Table.Tr>}
              {!isLoading && people?.length === 0 &&
                <Table.Tr>
                  <Table.Td colSpan={5}>
                    No people found.
                  </Table.Td>
                </Table.Tr>}
              {!isLoading && people?.map((person) => (
                <Table.Tr key={person.id}>
                  <Table.Td>{[person.firstName?.trim(), person.lastName?.trim()].filter(Boolean).join(' ') || 'Unnamed Person'}</Table.Td>
                  <Table.Td>
                    {person.email && (
                      <Anchor href={`mailto:${person.email}`}>
                        {person.email}
                      </Anchor>
                    )}
                  </Table.Td>
                  <Table.Td>{person.phone}</Table.Td>
                  <Table.Td>{person.hasAccount ? 'Linked' : person.hasPendingInvite ? 'Invited' : 'None'}</Table.Td>
                  <Table.Td>
                    <Anchor component={Link} to={`${person.id}`} state={peopleListState}>View Person</Anchor>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          {results && <Pagination page={page} lastPage={results.lastPage} otherParams={{ search }} />}
        </Table.ScrollContainer>
      </Container>
    </>
  );
}

export default AdminPeopleList;
