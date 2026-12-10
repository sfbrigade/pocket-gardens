import { Link, useLocation, useParams } from 'react-router';
import { Alert, Anchor, Badge, Button, Container, Group, Loader, Stack, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from 'src/Api';
import { plotStageLabel, publicPlotPath } from 'src/plots';
import {
  cleanPlantValue,
  isUnavailablePlant,
  isValidPlantId,
  plantDisplayTitle,
  plantingStateLabel,
} from './admin-plants';
import { PlantDetailPhoto } from './PlantPhoto';

function ReferenceField ({ label, value, italic = false }) {
  const cleaned = cleanPlantValue(value);
  return (
    <Group gap='xs' align='baseline'>
      <Text component='dt' fw={600} miw={130}>{label}</Text>
      <Text component='dd' m={0} c={cleaned ? undefined : 'dimmed'} fs={cleaned && italic ? 'italic' : undefined}>
        {cleaned || 'Not recorded'}
      </Text>
    </Group>
  );
}

function AdminPlantDetail () {
  const { id } = useParams();
  const { state: plantListState } = useLocation();
  const backToLibrary = {
    pathname: '/admin/plants',
    search: plantListState?.plantListQueryString ?? '',
  };
  const validId = isValidPlantId(id);

  const query = useQuery({
    queryKey: ['admin-plants', 'detail', id],
    enabled: validId,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await Api.adminPlants.get(id, signal);
      return response.data;
    },
  });

  const unavailable = !validId || isUnavailablePlant(query.error);

  if (validId && query.isLoading) {
    return (
      <Container>
        <Anchor component={Link} to={backToLibrary}>Back to Plant Library</Anchor>
        <Group mt='md'><Loader aria-label='Loading plant' /></Group>
      </Container>
    );
  }

  if (unavailable) {
    return (
      <>
        <Head>
          <title>Plant Not Found</title>
        </Head>
        <Container>
          <Anchor component={Link} to={backToLibrary}>Back to Plant Library</Anchor>
          <Title mt='sm' mb='xs'>Plant not found</Title>
          <Text c='dimmed'>This plant record is unavailable or could not be found.</Text>
        </Container>
      </>
    );
  }

  if (query.isError) {
    return (
      <>
        <Head>
          <title>Plant Library</title>
        </Head>
        <Container>
          <Anchor component={Link} to={backToLibrary}>Back to Plant Library</Anchor>
          <Alert color='red' role='alert' mt='md'>
            <Group justify='space-between' gap='sm'>
              <Text size='sm'>Unable to load plant record.</Text>
              <Button variant='default' size='xs' disabled={query.isFetching} onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        </Container>
      </>
    );
  }

  const plant = query.data;
  const title = plantDisplayTitle(plant);
  const photos = plant.photos ?? [];
  const gardens = plant.gardens ?? [];

  return (
    <>
      <Head>
        <title>{title}</title>
      </Head>
      <Container>
        <Anchor component={Link} to={backToLibrary}>Back to Plant Library</Anchor>
        <Title mt='sm' mb='md'>{title}</Title>

        <Title order={2} size='h3' mb='xs'>Reference information</Title>
        <Stack component='dl' gap='xs' m={0} mb='lg'>
          <ReferenceField label='Plant name' value={plant.plantName} />
          <ReferenceField label='Common name' value={plant.commonName} />
          <ReferenceField label='Scientific name' value={plant.latinName} italic />
        </Stack>

        <Title order={2} size='h3' mb='xs'>Photos</Title>
        {photos.length === 0
          ? <Text c='dimmed' mb='lg'>No photos recorded.</Text>
          : (
            <Group gap='md' mb='lg'>
              {photos.map((photo, index) => (
                <PlantDetailPhoto
                  key={photo.id}
                  src={photo.url}
                  alt={`${title} photo ${index + 1}`}
                />
              ))}
            </Group>
            )}

        <Title order={2} size='h3' mb='xs'>Recorded gardens</Title>
        {gardens.length === 0
          ? <Text c='dimmed'>No garden links recorded.</Text>
          : (
            <Table.ScrollContainer minWidth={560}>
              <Table striped highlightOnHover>
                <Table.Thead>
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
                      <Table.Tr key={`${garden.plotId}-${garden.state}`}>
                        <Table.Td>
                          <Anchor component={Link} to={publicPlotPath(garden.plotId, 'plants')}>
                            {gardenName}
                          </Anchor>
                        </Table.Td>
                        <Table.Td>
                          {address || <Text component='span' c='dimmed' size='sm'>Not recorded</Text>}
                        </Table.Td>
                        <Table.Td>
                          <Badge variant='light' color='gray'>{plotStageLabel(garden.stage)}</Badge>
                        </Table.Td>
                        <Table.Td>
                          <Badge variant='light' color={garden.state === 'planned' ? 'blue' : 'green'}>
                            {plantingStateLabel(garden.state)}
                          </Badge>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            )}
      </Container>
    </>
  );
}

export default AdminPlantDetail;
