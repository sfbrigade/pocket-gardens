import { useId, useState } from 'react';
import { Button, Group, Menu, Stack, Text, TextInput, Title } from '@mantine/core';
import { Link } from 'react-router';
import { useExploreLinkOptions } from '../explore';
import { hasCoordinates, plotDisplayName, publicPlotPath, publicPlotUrl } from '../plots';
import { GardenPhoto, GardenStageBadge } from '../Components/GardenIdentity';

export function PlotHeaderActions ({ plot }) {
  const exploreLink = useExploreLinkOptions();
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
      <Group gap={4} className='garden-detail-links'>
        <Button variant='subtle' disabled={!url} aria-expanded={showShareLink} aria-controls={showShareLink ? sharePanelId : undefined} onClick={shareGarden}>Share</Button>
        {destination && (
          <Menu position='bottom-end' withinPortal>
            <Menu.Target><Button variant='subtle' aria-label='Get directions'>Directions</Button></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item component='a' href={`https://www.google.com/maps/dir/?api=1&destination=${destination}`} target='_blank' rel='noopener noreferrer'>Google Maps</Menu.Item>
              <Menu.Item component='a' href={`https://maps.apple.com/directions?destination=${destination}`} target='_blank' rel='noopener noreferrer'>Apple Maps</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
        <Button component={Link} to={`${publicPlotPath(plot.id)}/sign`} {...exploreLink} variant='subtle'>Print sign</Button>
      </Group>
      {showShareLink && (
        <Stack gap='xs' id={sharePanelId} className='garden-share-panel'>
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
      <div className='garden-detail-identity'>
        <Title order={2}>{name}</Title>
        <Group gap='xs'>
          <Text className='garden-id'>{plot.id}</Text>
          <GardenStageBadge stage={plot.stage} />
        </Group>
      </div>
      <GardenPhoto hero photo={plot.Photos?.[0]} alt={`Reference photo of ${name}`} />
    </>
  );
}
