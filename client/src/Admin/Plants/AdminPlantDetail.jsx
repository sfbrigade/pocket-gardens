import { Link, useLocation, useNavigationType, useParams } from 'react-router';
import { Alert, Anchor, Badge, Box, Button, Container, Flex, Group, Loader, Paper, Stack, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';
import { ChevronLeft, Pencil } from 'lucide-react';
import { validate as isUuid } from 'uuid';

import Api from 'src/Api';
import { plotStageColor, plotStageLabel, publicPlotPath } from 'src/plots';
import { cleanPlantValue, plantDisplayTitle } from './admin-plants';
import AdminPlantForm from './AdminPlantForm';
import classes from './AdminPlantDetail.module.css';
import { PlantDetailPhoto, PlantThumbnail } from './PlantPhoto';

function ReferenceField ({ label, value, italic = false, first = false }) {
  const cleaned = cleanPlantValue(value);
  return (
    <Flex
      direction={{ base: 'column', xs: 'row' }}
      gap={{ base: 2, xs: 'md' }}
      align={{ xs: 'baseline' }}
      px='md'
      py='sm'
      style={first ? undefined : { borderTop: '1px solid var(--mantine-color-default-border)' }}
    >
      <Text component='dt' size='sm' fw={600} c='dimmed' w={{ xs: 160 }} style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <Text
        component='dd'
        m={0}
        size={cleaned ? undefined : 'sm'}
        c={cleaned ? undefined : 'dimmed'}
        fs={cleaned ? (italic ? 'italic' : undefined) : 'italic'}
        className={classes.referenceValue}
      >
        {cleaned || 'Not recorded'}
      </Text>
    </Flex>
  );
}

function AdminPlantDetail ({ edit = false }) {
  const { id } = useParams();
  const { state: plantListState } = useLocation();
  const confirmation = useNavigationType() === 'REPLACE' && plantListState?.plantSaved;
  const backToLibrary = {
    pathname: '/admin/plants',
    search: typeof plantListState?.plantListQueryString === 'string' ? plantListState.plantListQueryString : '',
  };
  const validId = typeof id === 'string' && isUuid(id);

  const query = useQuery({
    queryKey: ['admin-plants', edit ? 'edit' : 'detail', id],
    ...(edit && { gcTime: 0, staleTime: Infinity }),
    enabled: validId,
    networkMode: 'always',
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await Api.adminPlants.get(id, signal);
      return response.data;
    },
  });

  const status = query.error?.response?.status;
  const unavailable = !validId || [404, 422].includes(status);
  const plant = unavailable || [401, 403].includes(status) ? null : query.data;
  if (edit && plant) return <AdminPlantForm key={id} plant={plant} />;
  const title = plant ? plantDisplayTitle(plant) : unavailable ? 'Plant Not Found' : 'Plant Library';

  let body;
  if (unavailable) {
    body = (
      <Box mt='sm'>
        <Title mb='xs'>Plant not found</Title>
        <Text c='dimmed'>This plant record is unavailable or could not be found.</Text>
      </Box>
    );
  } else if (query.isError && !plant) {
    body = (
      <Alert color='red' role='alert' mt='md' radius='md'>
        <Group justify='space-between' gap='sm'>
          <Text size='sm'>Unable to load plant record.</Text>
          <Button variant='default' size='xs' radius='xl' disabled={query.isFetching} onClick={() => query.refetch()}>
            Try again
          </Button>
        </Group>
      </Alert>
    );
  } else if (query.isPending) {
    body = <Group mt='md'><Loader aria-label='Loading plant' /></Group>;
  } else {
    const photos = plant.photos ?? [];
    const gardens = plant.gardens ?? [];
    const latinSubtitle = cleanPlantValue(plant.latinName);
    const showLatinSubtitle = Boolean(latinSubtitle && latinSubtitle.toLowerCase() !== title.toLowerCase());

    body = (
      <>
        {query.isRefetchError && (
          <Alert color='yellow' role='alert' mt='md' radius='md'>
            <Group justify='space-between' gap='sm'>
              <Text size='sm'>Unable to refresh plant details.</Text>
              <Button variant='default' size='xs' radius='xl' disabled={query.isFetching} onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        <Group align='flex-start' gap='md' mt='sm' mb='lg'>
          <PlantThumbnail src={photos[0]?.url} alt='' size={56} />
          <Box miw={0} flex='1 1 220px'>
            <Title className={classes.title}>{title}</Title>
            {showLatinSubtitle && (
              <Text size='md' fs='italic' c='dimmed' mt={2}>
                {latinSubtitle}
              </Text>
            )}
          </Box>
          <Button component={Link} to='edit' state={{ plantListQueryString: backToLibrary.search }} radius='xl' leftSection={<Pencil size={16} aria-hidden='true' />}>
            Edit plant
          </Button>
        </Group>

        <Box mb='xl'>
          <Title order={2} size='h3' mb='xs'>Reference information</Title>
          <Paper withBorder radius='lg' style={{ overflow: 'hidden' }}>
            <Stack component='dl' gap={0} m={0}>
              <ReferenceField label='Plant name' value={plant.plantName} first />
              <ReferenceField label='Common name' value={plant.commonName} />
              <ReferenceField label='Scientific name' value={plant.latinName} italic />
              <ReferenceField label='Characteristics' value={plant.characteristics} />
              <ReferenceField label='General care instructions' value={plant.careInstructions} />
            </Stack>
          </Paper>
        </Box>

        <Box mb='xl'>
          <Group align='baseline' gap='xs' mb='xs'>
            <Title order={2} size='h3'>Photos</Title>
            {photos.length > 0 && (
              <Text size='sm' c='dimmed' style={{ fontVariantNumeric: 'tabular-nums' }}>{photos.length}</Text>
            )}
          </Group>
          {photos.length === 0
            ? (
              <Paper p='md' radius='md' bg='var(--garden-tint)' bd='1px dashed var(--mantine-color-default-border)'>
                <Text size='sm' c='dimmed'>No photos recorded.</Text>
              </Paper>
              )
            : (
              <Group gap='md'>
                {photos.map((photo, index) => (
                  <PlantDetailPhoto
                    key={photo.id}
                    src={photo.url}
                    alt={`${title} photo ${index + 1}`}
                  />
                ))}
              </Group>
              )}
        </Box>

        <Box>
          <Group align='baseline' gap='xs' mb='xs'>
            <Title order={2} size='h3'>Recorded gardens</Title>
            <Text size='sm' c='dimmed' style={{ fontVariantNumeric: 'tabular-nums' }}>
              {gardens.length === 1 ? '1 garden' : `${gardens.length} gardens`}
            </Text>
          </Group>
          {gardens.length === 0
            ? (
              <Paper p='md' radius='md' bg='var(--garden-tint)' bd='1px dashed var(--mantine-color-default-border)'>
                <Text size='sm' c='dimmed'>No garden links recorded.</Text>
              </Paper>
              )
            : (
              <Paper withBorder radius='lg' style={{ overflow: 'hidden' }}>
                <Table.ScrollContainer minWidth={560}>
                  <Table highlightOnHover verticalSpacing='sm' horizontalSpacing='md'>
                    <Table.Thead bg='var(--garden-tint)' c='dimmed' style={{ whiteSpace: 'nowrap' }}>
                      <Table.Tr>
                        <Table.Th>Garden</Table.Th>
                        <Table.Th>Address</Table.Th>
                        <Table.Th>Garden stage</Table.Th>
                        <Table.Th>Planting status</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {gardens.map((garden) => {
                        const gardenName = cleanPlantValue(garden.name) || 'Pocket garden';
                        const address = cleanPlantValue(garden.streetAddress);
                        return (
                          <Table.Tr key={garden.plotId}>
                            <Table.Td>
                              <Anchor component={Link} to={publicPlotPath(garden.plotId, 'plants')} c='leaf.7' fw={600} underline='always'>
                                {gardenName}
                              </Anchor>
                            </Table.Td>
                            <Table.Td>
                              {address || <Text component='span' size='sm' c='dimmed' fs='italic'>Not recorded</Text>}
                            </Table.Td>
                            <Table.Td>
                              <Badge radius='xl' variant='light' tt='none' fw={600} color={plotStageColor(garden.stage)}>
                                {plotStageLabel(garden.stage)}
                              </Badge>
                            </Table.Td>
                            <Table.Td>
                              <Badge radius='xl' variant='light' tt='none' fw={600} color={garden.state === 'planned' ? 'blue' : 'leaf'}>
                                {garden.state === 'planned' ? 'Planned' : 'Current'}
                              </Badge>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Paper>
              )}
        </Box>
      </>
    );
  }

  return (
    <>
      <Head>
        <title>{title}</title>
      </Head>
      <Container pb='xl'>
        <Button
          component={Link}
          to={backToLibrary}
          variant='subtle'
          color='leaf'
          size='compact-sm'
          px='xs'
          ml='-xs'
          leftSection={<ChevronLeft size={16} aria-hidden='true' />}
        >
          Back to Plant Library
        </Button>
        {!edit && (confirmation === 'added' || confirmation === 'updated') && (
          <Alert color='leaf' role='status' my='sm'>Plant {confirmation}.</Alert>
        )}
        {body}
      </Container>
    </>
  );
}

export default AdminPlantDetail;
