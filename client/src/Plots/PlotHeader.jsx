import { useId, useState } from 'react';
import { Badge, Button, Group, Stack, Text, TextInput, Title } from '@mantine/core';
import { plotStageLabel } from '../plots';
import { useStaticContext } from '../StaticContext';

export default function PlotHeader ({ plot }) {
  const publicOrigin = useStaticContext()?.publicOrigin;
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

    const url = new URL(`/plots/${encodeURIComponent(plot.id)}`, publicOrigin || window.location.origin).href;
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
      <Group align='flex-start' justify='space-between' wrap='nowrap'>
        <Title order={2}>{name}</Title>
        <Button variant='light' style={{ flexShrink: 0 }} aria-expanded={!!shareUrl} aria-controls={shareUrl ? sharePanelId : undefined} onClick={shareGarden}>Share</Button>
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
