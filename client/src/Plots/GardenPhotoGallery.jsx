import { useState } from 'react';
import { ActionIcon, Box, Button, Center, Group, Image, Modal, Stack, Text } from '@mantine/core';
import { getHotkeyHandler } from '@mantine/hooks';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { photoVariantUrl } from 'src/photo-url';
import { formatVisitDate } from 'src/visit-date';
import classes from './GardenPhotoGallery.module.css';

function gardenPhotoCaption (photo) {
  if (photo.kind === 'reference') return `Garden reference photo ${photo.number}`;
  return [formatVisitDate(photo.date), photo.credit].filter(Boolean).join(' · ');
}

// Retry and navigation buttons can disappear while focused. Keep arrow keys in the dialog.
function retainDialogFocus (button) {
  return () => {
    if (button === document.activeElement) button.closest('[role="dialog"]')?.focus({ preventScroll: true });
  };
}

function GalleryImage ({ photo }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (failed) {
    return (
      <Stack align='center' gap='xs'>
        <Text role='status'>Photo unavailable</Text>
        <Button ref={retainDialogFocus} variant='default' mih='var(--garden-tap)' onClick={() => { setAttempt(attempt + 1); setFailed(false); }}>Try again</Button>
      </Stack>
    );
  }

  // A reference photo's redirect can be cached even when the image request failed.
  const baseUrl = photoVariantUrl(photo.url, 1200);
  const src = attempt ? `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}retry=${attempt}` : baseUrl;
  return (
    <Image
      src={src}
      alt={photo.kind === 'reference' ? gardenPhotoCaption(photo) : `Visit photo ${photo.number}`}
      fit='contain'
      decoding='async'
      w='100%'
      h='100%'
      onError={() => setFailed(true)}
    />
  );
}

export default function GardenPhotoGallery ({ photos, index, onSelect, onClose, desktop }) {
  const photo = photos[index];
  const first = index === 0;
  const last = index === photos.length - 1;

  function move (step) {
    const next = photos[index + step];
    if (photo && next) onSelect(next);
  }

  return (
    <Modal
      opened={!!photo}
      onClose={onClose}
      onKeyDown={getHotkeyHandler([
        ['ArrowLeft', () => move(-1)],
        ['ArrowRight', () => move(1)],
      ])}
      title='Garden photos'
      closeButtonProps={{ 'aria-label': 'Close photo gallery', size: 'var(--garden-tap)' }}
      fullScreen={!desktop}
      centered
      size='xl'
      classNames={{ content: classes.content, body: classes.body }}
    >
      {photo && (
        <>
          <Center className={classes.stage} bg='var(--garden-tint)' bdrs='md'>
            <GalleryImage key={photo.key} photo={photo} />
          </Center>
          <Group justify='center' wrap='nowrap' gap='xs'>
            {photos.length > 1 && (
              <ActionIcon ref={retainDialogFocus} aria-label='Previous photo' variant='default' size='var(--garden-tap)' aria-disabled={first} data-disabled={first || undefined} onClick={() => move(-1)}>
                <ChevronLeft aria-hidden='true' />
              </ActionIcon>
            )}
            <Box flex={1} miw={0} ta='center' aria-live='polite' aria-atomic='true'>
              <Text size='sm' fw={600}>{index + 1} of {photos.length}</Text>
              <Text size='sm' className={classes.caption}>{gardenPhotoCaption(photo)}</Text>
            </Box>
            {photos.length > 1 && (
              <ActionIcon ref={retainDialogFocus} aria-label='Next photo' variant='default' size='var(--garden-tap)' aria-disabled={last} data-disabled={last || undefined} onClick={() => move(1)}>
                <ChevronRight aria-hidden='true' />
              </ActionIcon>
            )}
          </Group>
        </>
      )}
    </Modal>
  );
}
