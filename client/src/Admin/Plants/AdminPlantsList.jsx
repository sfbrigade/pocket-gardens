import { useRef, useState } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { Alert, Anchor, Button, Container, Group, Loader, Table, Text, TextInput, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from 'src/Api';
import {
  cleanPlantValue,
  MAX_PLANT_LIBRARY_PAGE,
  MAX_PLANT_SEARCH_LENGTH,
  normalizePlantSearch,
  parsePlantLibraryParams,
  PLANT_LIBRARY_PAGE_SIZE,
  plantDisplayTitle,
  plantLibraryHref,
  plantLibrarySearch,
} from './admin-plants';
import { PlantThumbnail } from './PlantPhoto';

function AdminPlantsList () {
  const [searchParams, setSearchParams] = useSearchParams();
  const { key: locationKey, search: plantListQueryString } = useLocation();
  const isHistoryNavigation = useNavigationType() === 'POP';
  const inputRef = useRef(null);

  const { search, page } = parsePlantLibraryParams(searchParams);
  const plantListState = { plantListQueryString };
  const [draft, setDraft] = useState(null);

  if (draft && draft.locationKey !== locationKey) {
    const keepDraft = !isHistoryNavigation && draft.submittedSearch === search;
    // Record the new key so the draft clears when Back returns to where typing began.
    setDraft(keepDraft ? { ...draft, locationKey } : null);
  }
  const searchInput = draft?.value ?? search;

  const { data: results, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['admin-plants', 'list', search, page],
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await Api.adminPlants.index({
        offset: (page - 1) * PLANT_LIBRARY_PAGE_SIZE,
        pageSize: PLANT_LIBRARY_PAGE_SIZE,
        ...(search ? { search } : {}),
      }, signal);
      return {
        plants: response.data,
        hasMore: response.headers?.['x-next-offset'] != null,
      };
    },
  });

  const plants = results?.plants;
  const canGoNext = !isError && Boolean(results?.hasMore) && page < MAX_PLANT_LIBRARY_PAGE;

  return (
    <>
      <Head>
        <title>Plant Library</title>
      </Head>
      <Container pb='xl'>
        <Title mb='md'>Plant Library</Title>
        <form
          role='search'
          onSubmit={(event) => {
            event.preventDefault();
            const submitted = normalizePlantSearch(searchInput);
            setDraft(null);
            setSearchParams(plantLibrarySearch(submitted, 1));
          }}
        >
          <Group align='flex-end' gap='xs' wrap='wrap' mb='md'>
            <TextInput
              ref={inputRef}
              style={{ flex: '1 1 240px' }}
              value={searchInput}
              onChange={(event) => setDraft({ locationKey, submittedSearch: search, value: event.currentTarget.value })}
              label='Search plants'
              placeholder='Plant, common, or scientific name'
              maxLength={MAX_PLANT_SEARCH_LENGTH}
            />
            <Button type='submit'>Search</Button>
            {(searchInput || search) && (
              <Button
                type='button'
                variant='subtle'
                onClick={() => {
                  setDraft(null);
                  if (search) setSearchParams({});
                  inputRef.current?.focus();
                }}
              >
                Clear search
              </Button>
            )}
          </Group>
        </form>

        {isError
          ? (
            <Alert color='red' role='alert' mb='md'>
              <Group justify='space-between' gap='sm'>
                <Text size='sm'>Unable to load Plant Library.</Text>
                <Button variant='default' size='xs' disabled={isFetching} onClick={() => refetch()}>
                  Try again
                </Button>
              </Group>
            </Alert>
            )
          : (
            <Table.ScrollContainer minWidth={600}>
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Plant</Table.Th>
                    <Table.Th>Common name</Table.Th>
                    <Table.Th>Scientific name</Table.Th>
                    <Table.Th>Recorded gardens</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {isPending && (
                    <Table.Tr>
                      <Table.Td colSpan={4}>
                        <Group justify='center' py='lg'><Loader aria-label='Loading plants' /></Group>
                      </Table.Td>
                    </Table.Tr>
                  )}
                  {!isPending && plants?.length === 0 && (
                    <Table.Tr>
                      <Table.Td colSpan={4}>
                        {page > 1
                          ? (
                            <Group gap='xs'>
                              <Text>No plants on this page.</Text>
                              <Anchor component={Link} to={plantLibraryHref(search, 1)} c='var(--garden-accent)' fw={500} underline='always'>Go to page 1</Anchor>
                            </Group>
                            )
                          : search
                            ? 'No plants match your search.'
                            : 'No plants in the library yet.'}
                      </Table.Td>
                    </Table.Tr>
                  )}
                  {!isPending && plants?.map((plant) => {
                    const commonName = cleanPlantValue(plant.commonName);
                    const latinName = cleanPlantValue(plant.latinName);
                    return (
                      <Table.Tr key={plant.id}>
                        <Table.Td>
                          <Group gap='sm' wrap='nowrap'>
                            <PlantThumbnail src={plant.photos?.[0]?.url} alt='' />
                            <Anchor component={Link} to={plant.id} state={plantListState} c='var(--garden-accent)' fw={500} underline='always'>
                              {plantDisplayTitle(plant)}
                            </Anchor>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          {commonName || <Text component='span' c='dimmed' size='sm'>Not recorded</Text>}
                        </Table.Td>
                        <Table.Td>
                          {latinName
                            ? <Text component='span' fs='italic'>{latinName}</Text>
                            : <Text component='span' c='dimmed' size='sm'>Not recorded</Text>}
                        </Table.Td>
                        <Table.Td>{plant.gardenCount === 1 ? '1 garden' : `${plant.gardenCount} gardens`}</Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            )}

        {(page > 1 || canGoNext) && (
          <Group mt='md'>
            {page > 1
              ? (
                <Button component={Link} to={plantLibraryHref(search, page - 1)} variant='default'>
                  Previous
                </Button>
                )
              : (
                <Button disabled variant='default'>
                  Previous
                </Button>
                )}

            <Text size='sm'>Page {page}</Text>

            {canGoNext
              ? (
                <Button component={Link} to={plantLibraryHref(search, page + 1)} variant='default'>
                  Next
                </Button>
                )
              : (
                <Button disabled variant='default'>
                  Next
                </Button>
                )}
          </Group>
        )}
      </Container>
    </>
  );
}

export default AdminPlantsList;
