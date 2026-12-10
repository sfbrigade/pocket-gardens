import { useRef, useState } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { Alert, Anchor, Box, Button, Container, Group, Loader, Paper, Table, Text, TextInput, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';
import { Search } from 'lucide-react';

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

const TABLE_STYLES = {
  thead: { backgroundColor: 'var(--garden-tint)' },
  th: { color: 'var(--mantine-color-dimmed)', whiteSpace: 'nowrap' },
};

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
        <Box mb='md'>
          <Title ff='var(--garden-display-font)' fw={600} lts='-0.015em' mb={4}>Plant Library</Title>
          <Text size='sm' c='dimmed'>
            Internal reference of plants recorded across Pocket Gardens.
          </Text>
        </Box>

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
              leftSection={<Search size={16} aria-hidden='true' />}
              value={searchInput}
              onChange={(event) => setDraft({ locationKey, submittedSearch: search, value: event.currentTarget.value })}
              label='Search plants'
              placeholder='Plant, common, or scientific name'
              maxLength={MAX_PLANT_SEARCH_LENGTH}
            />
            <Button type='submit' radius='xl'>Search</Button>
            {(searchInput || search) && (
              <Button
                type='button'
                variant='subtle'
                radius='xl'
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
            <Alert color='red' role='alert' mb='md' radius='md'>
              <Group justify='space-between' gap='sm'>
                <Text size='sm'>Unable to load Plant Library.</Text>
                <Button variant='default' size='xs' radius='xl' disabled={isFetching} onClick={() => refetch()}>
                  Try again
                </Button>
              </Group>
            </Alert>
            )
          : (
            <Paper withBorder radius='lg' style={{ overflow: 'hidden' }}>
              <Table.ScrollContainer minWidth={600}>
                <Table highlightOnHover verticalSpacing='sm' horizontalSpacing='md' styles={TABLE_STYLES}>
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
                                <Anchor component={Link} to={plantLibraryHref(search, 1)} c='leaf.7' fw={600} underline='always'>Go to page 1</Anchor>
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
                              <Anchor component={Link} to={plant.id} state={plantListState} c='leaf.7' fw={600} underline='always'>
                                {plantDisplayTitle(plant)}
                              </Anchor>
                            </Group>
                          </Table.Td>
                          <Table.Td>
                            {commonName || <Text component='span' size='sm' c='dimmed' fs='italic'>Not recorded</Text>}
                          </Table.Td>
                          <Table.Td>
                            {latinName
                              ? <Text component='span' fs='italic'>{latinName}</Text>
                              : <Text component='span' size='sm' c='dimmed' fs='italic'>Not recorded</Text>}
                          </Table.Td>
                          <Table.Td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {plant.gardenCount === 1 ? '1 garden' : `${plant.gardenCount} gardens`}
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            </Paper>
            )}

        {(page > 1 || canGoNext) && (
          <Group mt='md'>
            {page > 1
              ? (
                <Button component={Link} to={plantLibraryHref(search, page - 1)} variant='default' radius='xl'>
                  Previous
                </Button>
                )
              : (
                <Button disabled variant='default' radius='xl'>
                  Previous
                </Button>
                )}

            <Text size='sm' c='dimmed' style={{ fontVariantNumeric: 'tabular-nums' }}>Page {page}</Text>

            {canGoNext
              ? (
                <Button component={Link} to={plantLibraryHref(search, page + 1)} variant='default' radius='xl'>
                  Next
                </Button>
                )
              : (
                <Button disabled variant='default' radius='xl'>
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
