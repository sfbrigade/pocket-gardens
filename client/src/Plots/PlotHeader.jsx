import { useId } from 'react';
import { Alert, Box, Button, Group, Menu, Stack, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { useClipboard, useDisclosure } from '@mantine/hooks';
import { Camera, Pencil, Printer, Share, Navigation } from 'lucide-react';
import { Link } from 'react-router';
import { hasCoordinates, plotDisplayName, publicPlotPath, publicPlotUrl } from 'src/plots';
import { formatVisitDate } from 'src/visit-date';
import { GardenId, GardenPhoto, GardenStageBadge } from 'components/GardenIdentity';
import classes from 'src/Plots/PlotHeader.module.css';

export const PlotToolbarButton = Button.withProps({
  variant: 'subtle',
  classNames: { root: classes.toolbarAction, label: classes.toolbarActionLabel },
});

export function PlotHeaderActions ({ plot, canEdit, activeTab, actionLink }) {
  const link = { ...actionLink, state: { ...actionLink.state, gardenTab: activeTab } };
  const url = publicPlotUrl(plot.id);
  const sharePanelId = useId();
  const [showShareLink, { open: openShareLink, close: closeShareLink }] = useDisclosure(false);
  const clipboard = useClipboard();
  const name = plotDisplayName(plot);
  const destination = hasCoordinates(plot) && encodeURIComponent([plot.Latitude, plot.Longitude].join(','));

  async function shareGarden () {
    clipboard.reset();
    if (showShareLink) {
      closeShareLink();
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
    openShareLink();
  }

  return (
    <>
      <Group gap={4}>
        {canEdit && (
          <PlotToolbarButton component={Link} to={`${publicPlotPath(plot.id)}/edit`} {...link} data-garden-action='edit' aria-label='Edit garden details'>
            <Pencil size={19} aria-hidden='true' /><span>Edit</span>
          </PlotToolbarButton>
        )}
        <PlotToolbarButton disabled={!url} aria-expanded={showShareLink} aria-controls={showShareLink ? sharePanelId : undefined} onClick={shareGarden}><Share size={19} aria-hidden='true' /><span>Share</span></PlotToolbarButton>
        {destination && (
          <Menu position='bottom-end' withinPortal>
            <Menu.Target><PlotToolbarButton aria-label='Get directions'><Navigation size={19} aria-hidden='true' /><span>Directions</span></PlotToolbarButton></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item component='a' href={`https://www.google.com/maps/dir/?api=1&destination=${destination}`} target='_blank' rel='noopener noreferrer'>Google Maps</Menu.Item>
              <Menu.Item component='a' href={`https://maps.apple.com/directions?destination=${destination}`} target='_blank' rel='noopener noreferrer'>Apple Maps</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
        <PlotToolbarButton component={Link} to={`${publicPlotPath(plot.id)}/sign`} {...link} data-garden-action='sign'><Printer size={19} aria-hidden='true' /><span>Print sign</span></PlotToolbarButton>
      </Group>
      {showShareLink && (
        <Stack gap='xs' id={sharePanelId} w='100%' pt={4} pb={6}>
          {plot.stage === 'archived' && <Text size='sm'>Only signed-in users can view this archived garden.</Text>}
          <TextInput label='Garden link' autoFocus readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
          <Group gap='xs'>
            <Button variant='default' onClick={() => { clipboard.reset(); clipboard.copy(url); }}>Copy link</Button>
            <Text size='sm' role='status'>
              {clipboard.error ? 'Select and copy the garden link.' : clipboard.copied ? 'Link copied.' : ''}
            </Text>
          </Group>
        </Stack>
      )}
    </>
  );
}

export default function PlotHeader ({ plot, photoCount, onOpenPhotos }) {
  const name = plotDisplayName(plot);
  const label = photoCount === 1 ? 'View photo (1)' : `View photos (${photoCount})`;
  const hero = <GardenPhoto hero photo={plot.Photos?.[0]} alt={`Reference photo of ${name}`} />;
  return (
    <>
      <Box px={20} py={18} className={classes.detailIdentity}>
        <Title order={1} fz='1.625rem' mb={8}>{name}</Title>
        <Group gap='xs'>
          <GardenId>{plot.displayId}</GardenId>
          <GardenStageBadge stage={plot.stage} />
        </Group>
        {plot.stage === 'archived' && <Alert mt='sm'>Archived garden. This garden and its history are read-only.</Alert>}
        {plot.stage === 'paused' && <Alert mt='sm'>Garden work is on hold. You can still record observations, notes, and photos.</Alert>}
        {plot.latestVisitDate && (
          <Text size='sm' c='dimmed' mt='xs'>
            Last visit <time dateTime={plot.latestVisitDate}>{formatVisitDate(plot.latestVisitDate)}</time>
          </Text>
        )}
      </Box>
      {photoCount > 0
        ? (
            <UnstyledButton display='block' pos='relative' w='100%' aria-label={label} aria-haspopup='dialog' onClick={onOpenPhotos} className={classes.hero}>
              {hero}
              <Group component='span' gap={6} pos='absolute' right={14} bottom={12} px={10} py={7} bdrs='md' bg='var(--garden-surface)' c='var(--garden-ink)' bd='1px solid var(--garden-line)' fz='sm' fw={600}>
                <Camera size={16} aria-hidden='true' />{label}
              </Group>
            </UnstyledButton>
          )
        : hero}
    </>
  );
}
