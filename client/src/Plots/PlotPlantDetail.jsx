import { useEffect, useId, useRef } from 'react';
import { Alert, Anchor, Badge, Box, Button, Container, Divider, Group, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import { useDisclosure, useMounted } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { validate as isUuid } from 'uuid';

import { GardenId } from 'components/GardenIdentity';
import { PlantDetailPhoto } from 'components/PlantPhoto';
import { useAuthContext } from 'src/AuthContext';
import { isActiveAdmin } from 'src/auth-session';
import { exploreBackLink, exploreLinkOptions, exploreOrigin, gardenReturnOptions } from 'src/explore';
import { MaintenanceActions } from 'src/Maintenance/MaintenanceHistory';
import { useMaintenanceCapabilities } from 'src/Maintenance/maintenance-queries';
import { cleanPlantValue, plantDisplayTitle } from 'src/plants';
import { isReservedPlotId, plotPlantQueryOptions, publicPlotPath } from 'src/plots';
import { formatRelativeDate, formatVisitDate, todayInPacific } from 'src/visit-date';
import { UnavailableGarden } from 'src/Plots/PlotLoadStatus';
import classes from 'src/Plots/PlotPlantDetail.module.css';

function GardenPlanting ({ detail, today, editLink }) {
  const { planting, garden, lastRecordedPlantingDate } = detail;
  const planned = planting.state === 'planned';
  const note = planting.notes?.trim();
  const gardenNote = garden.gardenCareNote?.trim();

  const plantingDate = lastRecordedPlantingDate
    ? [formatVisitDate(lastRecordedPlantingDate), formatRelativeDate(lastRecordedPlantingDate, today ?? todayInPacific())].filter(Boolean).join(' · ')
    : null;

  return (
    <Paper component='section' bg='var(--garden-tint)' radius='lg' p='md'>
      <Group justify='space-between' gap='xs'>
        <Title order={2} size='h3'>At this garden</Title>
        <Group gap='xs'>
          <Badge color={planned ? 'blue' : 'leaf'} variant='light'>{planned ? 'Planned' : 'Current'}</Badge>
          {editLink && (
            <Button component={Link} {...editLink} variant='subtle' color='leaf' size='compact-sm' leftSection={<Pencil size={15} aria-hidden='true' />}>
              Edit planting
            </Button>
          )}
        </Group>
      </Group>
      <Stack component='dl' gap='xs' my='md'>
        <Group justify='space-between' gap={4}>
          <Text component='dt' c='dimmed'>Quantity</Text>
          <Text component='dd' m={0} fw={600}>{planting.quantity ?? 'Not recorded'}</Text>
        </Group>
        <Group justify='space-between' gap={4}>
          <Text component='dt' c='dimmed'>Last recorded planting</Text>
          <Text component='dd' m={0}>
            {plantingDate
              ? <time dateTime={lastRecordedPlantingDate}>{plantingDate}</time>
              : 'Planting date not recorded'}
          </Text>
        </Group>
      </Stack>
      <Divider color='var(--garden-line)' />
      <Title order={3} size='md' mt='md' mb={4}>Care for this planting</Title>
      <Text className={classes.note} c={note ? undefined : 'dimmed'}>{note || 'No care note recorded for this planting.'}</Text>
      {gardenNote && (
        <Box component='details' mt='xs'>
          <summary className={classes.summary}>Garden-wide care notes</summary>
          <Text className={classes.note}>{gardenNote}</Text>
        </Box>
      )}
    </Paper>
  );
}

function PlantReference ({ plant, title }) {
  const { user, isPending } = useAuthContext();
  const common = cleanPlantValue(plant.commonName);
  const latin = cleanPlantValue(plant.latinName);
  const description = cleanPlantValue(plant.characteristics);
  const care = cleanPlantValue(plant.careInstructions);
  const showCommon = common && common.toLowerCase() !== title.toLowerCase() && common.toLowerCase() !== latin?.toLowerCase();
  const hasText = showCommon || latin || description;

  return (
    <Stack component='section' gap='sm'>
      <Group justify='space-between' gap='xs'>
        <Title order={2} size='h3'>About this plant</Title>
        {!isPending && isActiveAdmin(user) && (
          <Button component={Link} to={`/admin/plants/${plant.id}/edit`} variant='subtle' color='leaf' leftSection={<Pencil size={16} aria-hidden='true' />}>
            Edit in Plant Library
          </Button>
        )}
      </Group>
      {(plant.photo || hasText) && (
        <Group align='flex-start' gap='md'>
          {plant.photo && <PlantDetailPhoto src={plant.photo.url} alt={`${title} in the Plant Library`} />}
          {hasText && (
            <Stack flex='1 1 220px' miw={0} gap='xs'>
              {showCommon && <Text fw={600}>{common}</Text>}
              {latin && <Text c='dimmed'>Scientific name · <i>{latin}</i></Text>}
              {description && <Text className={classes.note}>{description}</Text>}
            </Stack>
          )}
        </Group>
      )}
      {!plant.photo && !hasText && !care && <Text c='dimmed'>Plant reference information is not available yet.</Text>}
      {care && (
        <Box>
          <Title order={3} size='md'>General care reference</Title>
          <Text size='sm' c='dimmed' mb='xs'>From the Plant Library. Garden-specific care is listed above.</Text>
          <Text className={classes.note}>{care}</Text>
        </Box>
      )}
    </Stack>
  );
}

const visibleGardens = 8;

function OtherGardens ({ gardens, linkOptions }) {
  const [expanded, { toggle }] = useDisclosure();
  const listId = useId();
  const firstRevealedRef = useRef(null);
  useEffect(() => {
    if (expanded) firstRevealedRef.current?.focus();
  }, [expanded]);
  if (!gardens.length) return null;
  return (
    <section>
      <Title order={2} size='h3' mb='xs'>Also recorded at {gardens.length} other {gardens.length === 1 ? 'garden' : 'gardens'}</Title>
      <Stack component='ul' id={listId} role='list' gap={0} p={0} m={0} className={classes.gardens}>
        {(expanded ? gardens : gardens.slice(0, visibleGardens)).map((garden, index) => (
          <li key={garden.id}>
            <Anchor
              component={Link}
              ref={index === visibleGardens ? firstRevealedRef : undefined}
              to={publicPlotPath(garden.id, 'plants')}
              {...linkOptions}
              display='block'
              underline='never'
              className={classes.gardenLink}
            >
              <Group wrap='nowrap' gap='sm' mih='var(--garden-tap)' py='xs'>
                <Box flex={1} miw={0}>
                  <Text component='span' fw={600}>{garden.name?.trim() || 'Pocket garden'}</Text>
                  <GardenId component='div'>{garden.displayId}</GardenId>
                  {garden.address && <Text component='span' display='block' size='sm' c='dimmed'>{garden.address}</Text>}
                </Box>
                <ChevronRight size={18} aria-hidden='true' />
              </Group>
            </Anchor>
          </li>
        ))}
      </Stack>
      {gardens.length > visibleGardens && (
        <Button
          variant='subtle'
          color='leaf'
          mt='xs'
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={toggle}
        >
          {expanded ? 'Show fewer' : `Show all ${gardens.length} gardens`}
        </Button>
      )}
    </section>
  );
}

export default function PlotPlantDetail () {
  const { plotId, plantId } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const mounted = useMounted();
  const navigationState = mounted ? state : null;
  const origin = exploreOrigin(navigationState);
  const links = exploreLinkOptions(origin);
  const reserved = isReservedPlotId(plotId) || plotId.toLowerCase() === 'new';
  const invalid = reserved || !isUuid(plantId);
  const { user, isPending } = useAuthContext();
  const query = useQuery({ ...plotPlantQueryOptions(plotId, plantId, user?.id), enabled: mounted && !isPending && !invalid });
  const detail = isPending ? undefined : query.data;
  const refreshBlocked = query.isError || query.isPaused;
  const unavailable = invalid || (detail === null && !query.isError);
  const garden = detail?.garden;
  const { account, capabilities, authPending } = useMaintenanceCapabilities(mounted && !!garden);
  const title = detail && plantDisplayTitle(detail.plant, 'Plant name not recorded');
  const gardenName = garden?.name?.trim() || 'Pocket garden';
  useHead({ title: detail ? `${title} · ${gardenName}` : 'Plant details' });
  const backLink = reserved
    ? exploreBackLink(navigate, origin)
    : { to: publicPlotPath(garden?.id ?? plotId, 'plants'), ...gardenReturnOptions(navigationState) };
  const returnOptions = gardenReturnOptions(navigationState);
  const editPlantingLink = !isPending && isActiveAdmin(user) && garden && garden.stage !== 'archived'
    ? {
        to: `${publicPlotPath(plotId)}/plants/edit?plant=${encodeURIComponent(detail.planting.plantId)}`,
        ...returnOptions,
        state: { ...returnOptions.state, returnToPlantDetail: true },
      }
    : undefined;

  return (
    <Container size='xs' pb='xl' className={classes.page}>
      <Button component={Link} {...backLink} variant='subtle' color='leaf' px='xs' ml='-xs' mb='sm' leftSection={<ChevronLeft size={18} aria-hidden='true' />}>
        {reserved ? (origin ? 'Back to results' : 'Back to map') : 'Back to plants'}
      </Button>
      {navigationState?.plantsEdited && <Alert color='leaf' role='status' mb='md'>Plant inventory saved.</Alert>}
      {unavailable
        ? <UnavailableGarden>This plant record is unavailable.</UnavailableGarden>
        : query.isPending && !query.isPaused && <Group justify='center'><Loader aria-label='Loading plant details' /></Group>}
      {!unavailable && refreshBlocked && (
        <Alert color={detail ? 'yellow' : 'red'} role='alert' mb='md'>
          <Group justify='space-between'>
            <Text>{detail ? 'Unable to refresh plant details.' : 'Unable to load plant details.'}{query.isPaused && ' Waiting for a connection.'}</Text>
            {!query.isPaused && <Button variant='default' size='sm' loading={query.isFetching} onClick={() => query.refetch()}>Try again</Button>}
          </Group>
        </Alert>
      )}
      {detail && (
        <Stack gap='xl' key={`${garden.id}:${detail.plant.id}`}>
          <header>
            <Title ff='var(--garden-display-font)' fw={650}>{title}</Title>
            <Text fw={600} mt={4}>{gardenName}</Text>
            <GardenId>{garden.displayId}</GardenId>
            {garden.address && <Text c='dimmed' size='sm'>{garden.address}</Text>}
          </header>
          <GardenPlanting detail={detail} today={refreshBlocked ? undefined : detail.today} editLink={editPlantingLink} />
          <PlantReference plant={detail.plant} title={title} />
          <OtherGardens gardens={detail.otherGardens} linkOptions={links} />
          <Divider />
          <Group gap='xs'>
            <Button component={Link} to={publicPlotPath(garden.id, 'updates')} {...links} variant='light' color='leaf'>View garden history</Button>
            <MaintenanceActions inline plot={garden} plantId={detail.plant.id} account={account} capabilities={authPending ? undefined : capabilities.data} formLink={links} />
          </Group>
        </Stack>
      )}
    </Container>
  );
}
