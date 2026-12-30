import { useRef } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { Anchor, Box, Button, Container, Group, Loader, Paper, Table, Text, TextInput, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { Plus, Search } from 'lucide-react';

import AdminQueryStatus from 'src/Admin/AdminQueryStatus';
import table from 'src/Admin/AdminTable.module.css';
import { plantLibraryOptions } from './plant-queries';
import OffsetPagination from 'src/Admin/OffsetPagination';
import { useSearchDraft } from 'src/Admin/useSearchDraft';
import { cleanPlantValue, plantDisplayTitle } from 'src/plants';
import {
  MAX_PLANT_SEARCH_LENGTH,
  normalizePlantSearch,
  parsePlantLibraryParams,
  plantLibraryHref,
  plantLibrarySearch,
} from './admin-plants';
import { PlantThumbnail } from 'components/PlantPhoto';

function AdminPlantsList () {
  useHead({ title: 'Plant Library' });
  const [searchParams, setSearchParams] = useSearchParams();
  const { search: plantListQueryString } = useLocation();
  const inputRef = useRef(null);

  const { search, page } = parsePlantLibraryParams(searchParams);
  const plantListState = { plantListQueryString };
  const { value: searchInput, setValue: setSearchInput, clearDraft } = useSearchDraft(search);

  const query = useQuery(plantLibraryOptions(search, page));
  const { isLoading, isPlaceholderData } = query;
  const results = query.isError ? undefined : query.data;

  const plants = results?.plants;
  const canGoNext = !isPlaceholderData && Boolean(results?.hasMore);

  return (
    <Container pb='xl'>
      <Box mb='md'>
        <Group justify='space-between' mb={4}>
          <Title>Plant Library</Title>
          <Button component={Link} to='new' state={plantListState} radius='xl' leftSection={<Plus size={16} aria-hidden='true' />}>Add plant</Button>
        </Group>
        <Text size='sm' c='dimmed'>
          Internal reference of plants recorded across Pocket Gardens.
        </Text>
      </Box>

      <form
        role='search'
        onSubmit={(event) => {
          event.preventDefault();
          const submitted = normalizePlantSearch(searchInput);
          clearDraft();
          setSearchParams(plantLibrarySearch(submitted, 1));
        }}
      >
        <Group align='flex-end' gap='xs' wrap='wrap' mb='md'>
          <TextInput
            ref={inputRef}
            flex='1 1 240px'
            leftSection={<Search size={16} aria-hidden='true' />}
            value={searchInput}
            onChange={(event) => setSearchInput(event.currentTarget.value)}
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
                clearDraft();
                if (search) setSearchParams({});
                inputRef.current?.focus();
              }}
            >
              Clear search
            </Button>
          )}
        </Group>
      </form>

      <AdminQueryStatus query={query} message='Unable to load Plant Library.' />
      {!query.isError && (
        <Paper withBorder radius='lg' className={table.card}>
          <Table.ScrollContainer minWidth={600}>
            <Table highlightOnHover verticalSpacing='sm' horizontalSpacing='md'>
              <Table.Thead bg='var(--garden-tint)' c='dimmed' className={table.noWrap}>
                <Table.Tr>
                  <Table.Th>Plant</Table.Th>
                  <Table.Th>Common name</Table.Th>
                  <Table.Th>Scientific name</Table.Th>
                  <Table.Th>Recorded gardens</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {isLoading && (
                  <Table.Tr>
                    <Table.Td colSpan={4}>
                      <Group justify='center' py='lg'><Loader aria-label='Loading plants' /></Group>
                    </Table.Td>
                  </Table.Tr>
                )}
                {!isLoading && !isPlaceholderData && plants?.length === 0 && (
                  <Table.Tr>
                    <Table.Td colSpan={4}>
                      {page > 1
                        ? (
                            <Group gap='xs'>
                              <Text>No plants on this page.</Text>
                              <Anchor component={Link} to={plantLibraryHref(search, 1)} fw={600} underline='always'>Go to page 1</Anchor>
                            </Group>
                          )
                        : search
                          ? 'No plants match your search.'
                          : 'No plants in the library yet.'}
                    </Table.Td>
                  </Table.Tr>
                )}
                {!isLoading && plants?.map((plant) => {
                  const commonName = cleanPlantValue(plant.commonName);
                  const latinName = cleanPlantValue(plant.latinName);
                  return (
                    <Table.Tr key={plant.id}>
                      <Table.Td>
                        <Group gap='sm' wrap='nowrap'>
                          <PlantThumbnail src={plant.photos?.[0]?.url} alt='' />
                          <Anchor component={Link} to={plant.id} state={plantListState} fw={600} underline='always'>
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
                      <Table.Td className={`${table.count} ${table.noWrap}`}>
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

      <OffsetPagination
        page={page}
        hasMore={canGoNext}
        getHref={(targetPage) => plantLibraryHref(search, targetPage)}
      />
    </Container>
  );
}

export default AdminPlantsList;
