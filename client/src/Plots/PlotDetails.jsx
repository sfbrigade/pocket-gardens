import { Button, Group, Image, List, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router';
import classes from './PlotDetails.module.css';

import PocketGardensLinks from '../Components/PocketGardensLinks';
import { hasCoordinates, plotAddress, plotPermissionLabels, publicPlotPath } from '../plots.js';
import PlotStage from './PlotStage';

function GardenFacts ({ facts }) {
  const recorded = facts.filter(([, value]) => value != null && value !== '');
  if (!recorded.length) return <Text c='dimmed'>No details recorded yet.</Text>;
  return (
    <dl className={classes.facts}>
      {recorded.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

export function PlotPlants ({ plot }) {
  const plants = plot.plants ?? [];
  if (!plants.length) {
    return <section className={classes.detailSection}><Title order={2}>Plants</Title><Text c='dimmed'>No planned or current plants recorded.</Text></section>;
  }
  const planned = plants.filter(({ state }) => state === 'planned');
  const current = plants.filter(({ state }) => state !== 'planned');
  return (
    <div>
      {[[current, 'Current plants'], [planned, 'Planned plants']].filter(([items]) => items.length > 0).map(([items, label]) => (
        <section className={classes.detailSection} key={label}>
          <Title order={2}>{label}</Title>
          <ul className={classes.plantList} role='list'>
            {items.map((plant) => (
              <li key={plant.plantId}>
                <Group justify='space-between' gap='xs'>
                  <Text fw={600}>{plant.plantName || plant.commonName || plant.latinName || 'Plant name not recorded'}</Text>
                  <Text c='dimmed' size='sm'>{plant.quantity == null ? 'Quantity not recorded' : `× ${plant.quantity}`}</Text>
                </Group>
                {plant.notes && <Text size='sm' c='dimmed'>{plant.notes}</Text>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export default function PlotDetails ({ plot, editAccess, formLink }) {
  const { staffAccountId, canEditCareNote } = editAccess;
  const coordinates = hasCoordinates(plot) ? [plot.Latitude, plot.Longitude].join(', ') : undefined;
  const facts = [
    ['Permission', plotPermissionLabels[plot.permissionStatus]],
    ['Additional permission note', plot.permissionAdditionalNote],
    ['First planted', plot.firstPlanted],
    ['Bed type', plot['Bed Type']], ['Area', plot['Est. Area (Sq. Ft)'] != null ? `${plot['Est. Area (Sq. Ft)']} sq ft` : null],
    ['Sun', plot.sunExposure], ['Soil', plot['Soil Type']], ['Environmental notes', plot.environmentalNotes],
  ];
  return (
    <>
      {staffAccountId && <PlotStage key={`${staffAccountId}:${plot.id}`} plot={plot} accountId={staffAccountId} />}
      {(plot.gardenCareNote || canEditCareNote) && (
        <section className={classes.careNote}>
          <Title order={2}>Care note</Title>
          {plot.gardenCareNote
            ? <Text>{plot.gardenCareNote}</Text>
            : <Text size='sm' c='dimmed'>No care note recorded yet.</Text>}
          {canEditCareNote && (
            <Button component={Link} to={`${publicPlotPath(plot.id)}/edit?section=care`} {...formLink} data-garden-action='care' classNames={{ root: classes.careAction }} variant='subtle' size='compact-sm' mt='xs'>
              {plot.gardenCareNote ? 'Edit care note' : 'Add care note'}
            </Button>
          )}
        </section>
      )}
      <section className={classes.detailSection}>
        <Title order={2}>Location</Title>
        <GardenFacts facts={[
          ['Address', plotAddress(plot)], ['Look for', plot['Location Description']], ['Coordinates', coordinates],
        ]}
        />
      </section>
      <section className={classes.detailSection}>
        <Title order={2}>Carers</Title>
        {plot.assignedVolunteers?.length
          ? <List>{plot.assignedVolunteers.map(({ id, displayName }) => <List.Item key={id}>{displayName}</List.Item>)}</List>
          : <Text c='dimmed'>No carers assigned yet.</Text>}
      </section>
      <section className={classes.detailSection}>
        <Title order={2}>Garden information</Title>
        <GardenFacts facts={facts} />
        {plot.Photos?.length > 1 && (
          <details className={classes.referencePhotos}>
            <summary>More reference photos</summary>
            <Stack mt='sm'>
              {plot.Photos.slice(1).map((url, index) => <Image key={url} src={url} alt={`Garden reference photo ${index + 2}`} radius='md' mah={260} fit='contain' loading='lazy' />)}
            </Stack>
          </details>
        )}
      </section>
      <Group className={classes.detailSection} gap='md'><PocketGardensLinks size='sm' /></Group>
    </>
  );
}
