import { useId, useState } from 'react';
import { Button, Group, Menu, Stack, Text, TextInput, Title } from '@mantine/core';
import { Pencil, Printer, Share, Navigation } from 'lucide-react';
import { Link } from 'react-router';
import { hasCoordinates, plotDisplayName, publicPlotPath, publicPlotUrl } from '../plots';
import { formatVisitDate } from '../visit-date';
import { GardenPhoto, GardenStageBadge } from '../Components/GardenIdentity';
import identity from '../Components/GardenIdentity.module.css';
import classes from './PlotHeader.module.css';

export function PlotHeaderActions ({ plot, canEdit, activeTab, actionLink }) {
  const link = { ...actionLink, state: { ...actionLink.state, gardenTab: activeTab } };
  const url = publicPlotUrl(plot.id);
  const sharePanelId = useId();
  const [showShareLink, setShowShareLink] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const name = plotDisplayName(plot);
  const destination = hasCoordinates(plot) && encodeURIComponent([plot.Latitude, plot.Longitude].join(','));

  async function shareGarden () {
    setCopyMessage('');
    if (showShareLink) {
      setShowShareLink(false);
      return;
    }

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: name, url });
        return;
      } catch {
        // A device with no share targets can report the same error as cancellation.
      }
    }
    setShowShareLink(true);
  }

  async function copyLink () {
    try {
      await navigator.clipboard.writeText(url);
      setCopyMessage('Link copied.');
    } catch {
      setCopyMessage('Select and copy the garden link.');
    }
  }

  return (
    <>
      <Group gap={4} className={classes.detailLinks}>
        {canEdit && (
          <Button component={Link} to={`${publicPlotPath(plot.id)}/edit`} {...link} data-garden-action='edit' variant='subtle' classNames={{ root: classes.toolbarAction, label: classes.toolbarActionLabel }} aria-label='Edit garden details'>
            <Pencil size={19} aria-hidden='true' /><span>Edit</span>
          </Button>
        )}
        <Button variant='subtle' classNames={{ root: classes.toolbarAction, label: classes.toolbarActionLabel }} disabled={!url} aria-expanded={showShareLink} aria-controls={showShareLink ? sharePanelId : undefined} onClick={shareGarden}><Share size={19} aria-hidden='true' /><span>Share</span></Button>
        {destination && (
          <Menu position='bottom-end' withinPortal>
            <Menu.Target><Button variant='subtle' classNames={{ root: classes.toolbarAction, label: classes.toolbarActionLabel }} aria-label='Get directions'><Navigation size={19} aria-hidden='true' /><span>Directions</span></Button></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item component='a' href={`https://www.google.com/maps/dir/?api=1&destination=${destination}`} target='_blank' rel='noopener noreferrer'>Google Maps</Menu.Item>
              <Menu.Item component='a' href={`https://maps.apple.com/directions?destination=${destination}`} target='_blank' rel='noopener noreferrer'>Apple Maps</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
        <Button component={Link} to={`${publicPlotPath(plot.id)}/sign`} {...link} data-garden-action='sign' variant='subtle' classNames={{ root: classes.toolbarAction, label: classes.toolbarActionLabel }}><Printer size={19} aria-hidden='true' /><span>Print sign</span></Button>
      </Group>
      {showShareLink && (
        <Stack gap='xs' id={sharePanelId} className={classes.sharePanel}>
          <TextInput label='Garden link' autoFocus readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
          <Group gap='xs'>
            <Button variant='default' onClick={copyLink}>Copy link</Button>
            <Text size='sm' role='status'>{copyMessage}</Text>
          </Group>
        </Stack>
      )}
    </>
  );
}

export default function PlotHeader ({ plot }) {
  const name = plotDisplayName(plot);
  return (
    <>
      <div className={classes.detailIdentity}>
        <Title order={1}>{name}</Title>
        <Group gap='xs'>
          <Text className={identity.id}>{plot.id}</Text>
          <GardenStageBadge stage={plot.stage} />
        </Group>
        {plot.latestVisitDate && (
          <Text size='sm' c='dimmed' mt='xs'>
            Last visit <time dateTime={plot.latestVisitDate}>{formatVisitDate(plot.latestVisitDate)}</time>
          </Text>
        )}
      </div>
      <GardenPhoto hero photo={plot.Photos?.[0]} alt={`Reference photo of ${name}`} />
    </>
  );
}
