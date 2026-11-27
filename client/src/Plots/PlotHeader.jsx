import { useId, useState } from 'react';
import { Badge, Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { Link } from 'react-router';
import { plotStageLabel } from '../plots';
import { publicPlotPath, usePublicPlotUrl } from './plot-links';

export default function PlotHeader ({ plot }) {
  const url = usePublicPlotUrl(plot.id);
  const sharePanelId = useId();
  const [shareUrl, setShareUrl] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const name = plot['Pocket Garden Name'] || 'Pocket garden';
  const address = plot['Street City Address (for Maps)'] || plot['Street Address'];
  const locationDescription = plot['Location Description'];

  async function shareGarden () {
    setCopyMessage('');
    if (shareUrl) {
      setShareUrl('');
      return;
    }

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: name, url });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    setShareUrl(url);
  }

  async function copyLink () {
    try {
      await navigator.clipboard.writeText(shareUrl);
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
          <Button variant='light' disabled={!url} aria-expanded={!!shareUrl} aria-controls={shareUrl ? sharePanelId : undefined} onClick={shareGarden}>Share</Button>
          <Button component={Link} to={`${publicPlotPath(plot.id)}/sign`} variant='default'>Print sign</Button>
        </Group>
      </Group>
      {shareUrl && (
        <Stack gap='xs' id={sharePanelId}>
          <TextInput label='Garden link' autoFocus readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} />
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
