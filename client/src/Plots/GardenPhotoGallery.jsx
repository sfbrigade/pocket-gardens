import { useState } from 'react';
import { ActionIcon, Box, Button, Center, Group, Image, Modal, Stack, Text } from '@mantine/core';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { gardenPhotoCaption } from './garden-photos';
import classes from './GardenPhotoGallery.module.css';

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
  const src = attempt ? `${photo.url}?retry=${attempt}` : photo.url;
  return (
    <Image
      src={src}
      alt={photo.kind === 'reference' ? gardenPhotoCaption(photo) : `Visit photo ${photo.number}`}
      fit='contain'
      w='100%'
      h='100%'
      onError={() => setFailed(true)}
    />
  );
}

export default function GardenPhotoGallery ({ photos, index, onSelect, onClose, desktop }) {
  const photo = photos[index];

  function move (step) {
    const next = photos[index + step];
    if (next) onSelect(next);
  }

  function navigate (event) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  }

  return (
    <Modal
      opened={!!photo}
      onClose={onClose}
      onKeyDown={navigate}
      title='Garden photos'
      closeButtonProps={{ 'aria-label': 'Close photo gallery', size: 'var(--garden-tap)' }}
      fullScreen={!desktop}
      centered
      size='xl'
      classNames={classes}
    >
      {photo && (
        <>
          <Center className={classes.stage} bg='var(--garden-tint)' bdrs='md'>
            <GalleryImage key={photo.key} photo={photo} />
          </Center>
          <Group justify='center' wrap='nowrap' gap='xs'>
            {photos.length > 1 && (
              <ActionIcon ref={retainDialogFocus} aria-label='Previous photo' variant='default' size='var(--garden-tap)' aria-disabled={index === 0} onClick={() => move(-1)}>
                <ChevronLeft aria-hidden='true' />
              </ActionIcon>
            )}
            <Box flex={1} miw={0} ta='center' aria-live='polite' aria-atomic='true'>
              <Text size='sm' fw={600}>{index + 1} of {photos.length}</Text>
              <Text size='sm' className={classes.caption}>{gardenPhotoCaption(photo)}</Text>
            </Box>
            {photos.length > 1 && (
              <ActionIcon ref={retainDialogFocus} aria-label='Next photo' variant='default' size='var(--garden-tap)' aria-disabled={index === photos.length - 1} onClick={() => move(1)}>
                <ChevronRight aria-hidden='true' />
              </ActionIcon>
            )}
          </Group>
        </>
      )}
    </Modal>
  );
}
