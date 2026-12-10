import { Link, useLocation, useParams } from 'react-router';
import { Alert, Anchor, Badge, Box, Button, Container, Group, Loader, Table, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';
import { ChevronLeft } from 'lucide-react';

import Api from 'src/Api';
import { plotStageLabel, publicPlotPath } from 'src/plots';
import './AdminPlants.css';
import { cleanPlantValue, isValidPlantId, plantDisplayTitle } from './admin-plants';
import { PlantDetailPhoto, PlantThumbnail } from './PlantPhoto';

function ReferenceField ({ label, value, italic = false }) {
  const cleaned = cleanPlantValue(value);
  return (
    <div className='plant-detail-fact'>
      <dt>{label}</dt>
      <dd>
        {cleaned
          ? <Text component='span' fs={italic ? 'italic' : undefined}>{cleaned}</Text>
          : <Text component='span' size='sm' className='plant-library-unknown'>Not recorded</Text>}
      </dd>
    </div>
  );
}

function AdminPlantDetail () {
  const { id } = useParams();
  const { state: plantListState } = useLocation();
  const backToLibrary = {
    pathname: '/admin/plants',
    search: typeof plantListState?.plantListQueryString === 'string' ? plantListState.plantListQueryString : '',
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

  const unavailable = !validId || [404, 422].includes(query.error?.response?.status);
  const plant = query.data;
  const title = plant ? plantDisplayTitle(plant) : unavailable ? 'Plant Not Found' : 'Plant Library';

  let body;
  if (unavailable) {
    body = (
      <Box mt='sm'>
        <Title className='plant-library-title' mb='xs'>Plant not found</Title>
        <Text className='plant-library-subtitle'>This plant record is unavailable or could not be found.</Text>
      </Box>
    );
  } else if (query.isError) {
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
        <Group align='flex-start' gap='md' wrap='nowrap' mt='sm' mb='lg'>
          <PlantThumbnail src={photos[0]?.url} alt='' size={56} />
          <Box style={{ minWidth: 0 }}>
            <Title className='plant-library-title'>{title}</Title>
            {showLatinSubtitle && (
              <Text size='md' fs='italic' className='plant-library-subtitle' mt={2}>
                {latinSubtitle}
              </Text>
            )}
          </Box>
        </Group>

        <Box mb='xl'>
          <Title order={2} size='h3' className='plant-library-heading' mb='xs'>Reference information</Title>
          <Box className='plant-library-surface'>
            <dl className='plant-detail-facts'>
              <ReferenceField label='Plant name' value={plant.plantName} />
              <ReferenceField label='Common name' value={plant.commonName} />
              <ReferenceField label='Scientific name' value={plant.latinName} italic />
            </dl>
          </Box>
        </Box>

        <Box mb='xl'>
          <Group align='baseline' gap='xs' mb='xs'>
            <Title order={2} size='h3' className='plant-library-heading'>Photos</Title>
            {photos.length > 0 && (
              <Text size='sm' className='plant-library-subtitle plant-library-count'>{photos.length}</Text>
            )}
          </Group>
          {photos.length === 0
            ? <Box className='plant-library-empty'>No photos recorded.</Box>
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
            <Title order={2} size='h3' className='plant-library-heading'>Recorded gardens</Title>
            <Text size='sm' className='plant-library-subtitle plant-library-count'>
              {gardens.length === 1 ? '1 garden' : `${gardens.length} gardens`}
            </Text>
          </Group>
          {gardens.length === 0
            ? <Box className='plant-library-empty'>No garden links recorded.</Box>
            : (
              <Box className='plant-library-surface'>
                <Table.ScrollContainer minWidth={560}>
                  <Table className='plant-library-table' verticalSpacing='sm' horizontalSpacing='md'>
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
                          <Table.Tr key={garden.plotId}>
                            <Table.Td>
                              <Anchor component={Link} to={publicPlotPath(garden.plotId, 'plants')} c='var(--garden-accent)' fw={600} underline='always'>
                                {gardenName}
                              </Anchor>
                            </Table.Td>
                            <Table.Td>
                              {address || <Text component='span' size='sm' className='plant-library-unknown'>Not recorded</Text>}
                            </Table.Td>
                            <Table.Td>
                              <Badge radius='xl' variant='light' autoContrast={false} className='plant-library-stage' data-stage={garden.stage || undefined}>
                                {plotStageLabel(garden.stage)}
                              </Badge>
                            </Table.Td>
                            <Table.Td>
                              <Badge radius='xl' variant='light' autoContrast={false} className='plant-library-status' data-state={garden.state}>
                                {garden.state === 'planned' ? 'Planned' : 'Current'}
                              </Badge>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>
              </Box>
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
        <Anchor component={Link} to={backToLibrary} className='plant-library-back'>
          <ChevronLeft size={16} aria-hidden='true' />
          <span>Back to Plant Library</span>
        </Anchor>
        {body}
      </Container>
    </>
  );
}

export default AdminPlantDetail;
