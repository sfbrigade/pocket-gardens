import { useState } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { Anchor, Button, Container, Group, Loader, Table, TextInput, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from 'src/Api';
import Pagination from 'components/Pagination';

function AdminPeopleList () {
  const [searchParams, setSearchParams] = useSearchParams();
  const { key: locationKey, search: peopleListQueryString } = useLocation();
  const isHistoryNavigation = useNavigationType() === 'POP';

  const page = parseInt(searchParams.get('page') ?? '1', 10);
  const search = searchParams.get('search') ?? '';
  const peopleListState = { peopleListQueryString };
  const [draft, setDraft] = useState(null);

  if (draft && draft.locationKey !== locationKey) {
    const keepDraft = !isHistoryNavigation && draft.submittedSearch === search;
    // Record the new key so the draft clears when Back returns to where typing began.
    setDraft(keepDraft ? { ...draft, locationKey } : null);
  }
  const searchInput = draft?.value ?? search;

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
        <Title mb='md'>Manage People</Title>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSearchParams({ search: searchInput, page: '1' });
          }}
        >
          <TextInput
            value={searchInput}
            onChange={(event) => setDraft({ locationKey, submittedSearch: search, value: event.currentTarget.value })}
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
                <Table.Th>First name</Table.Th>
                <Table.Th>Last name</Table.Th>
                <Table.Th>Email</Table.Th>
                <Table.Th>Phone</Table.Th>
                <Table.Th>Account</Table.Th>
                <Table.Th>Actions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {isLoading &&
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    <Group justify='center' py='lg'><Loader /></Group>
                  </Table.Td>
                </Table.Tr>}
              {!isLoading && people?.length === 0 &&
                <Table.Tr>
                  <Table.Td colSpan={6}>
                    No people found.
                  </Table.Td>
                </Table.Tr>}
              {!isLoading && people?.map((person) => (
                <Table.Tr key={person.id}>
                  <Table.Td>{person.firstName}</Table.Td>
                  <Table.Td>{person.lastName}</Table.Td>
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
