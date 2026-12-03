import { useId, useState } from 'react';
import { Badge, Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { Link } from 'react-router';
import { useExploreLinkOptions } from '../explore';
import { plotAddress, plotDisplayName, plotStageLabel, publicPlotPath, publicPlotUrl } from '../plots';

export default function PlotHeader ({ plot }) {
  const exploreLink = useExploreLinkOptions();
  const url = publicPlotUrl(plot.id);
  const sharePanelId = useId();
  const [showShareLink, setShowShareLink] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const name = plotDisplayName(plot);
  const address = plotAddress(plot);
  const locationDescription = plot['Location Description'];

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
    <Stack gap='xs' style={{ overflowWrap: 'anywhere' }}>
      <Group align='flex-start' justify='space-between' gap='xs'>
        <Title order={2}>{name}</Title>
        <Group gap='xs'>
          <Button variant='light' disabled={!url} aria-expanded={showShareLink} aria-controls={showShareLink ? sharePanelId : undefined} onClick={shareGarden}>Share</Button>
          <Button component={Link} to={`${publicPlotPath(plot.id)}/sign`} {...exploreLink} variant='default'>Print sign</Button>
        </Group>
      </Group>
      {showShareLink && (
        <Stack gap='xs' id={sharePanelId}>
          <TextInput label='Garden link' autoFocus readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
          <Group gap='xs'>
            <Button variant='default' onClick={copyLink}>Copy link</Button>
            <Text size='sm' role='status'>{copyMessage}</Text>
          </Group>
        </Stack>
      )}
      <Badge color={plot.stage === 'archived' ? 'gray' : 'green'}>{plotStageLabel(plot.stage)}</Badge>
      {address && <Text size='sm'>{address}</Text>}
      {locationDescription && <Text size='sm' style={{ whiteSpace: 'pre-wrap' }}>{locationDescription}</Text>}
    </Stack>
  );
}
