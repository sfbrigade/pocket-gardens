import { ActionIcon, Button, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { ArrowDown, ArrowUp, Trash2, Upload } from 'lucide-react';

import DropzoneUploader from 'src/Components/DropzoneUploader';
import { PlantThumbnail } from './PlantPhoto';

export default function AdminPlantPhotos ({ form, disabled }) {
  const { photos } = form.values;

  // Append placeholders on selection so concurrent uploads keep the user's chosen order.
  function queue (entries) {
    form.setFieldValue('photos', current => [...current, ...entries.map(({ id, file }) => ({ localId: id, url: file.preview }))]);
  }

  function uploaded ({ id, filename }) {
    form.setFieldValue('photos', current => current.map(photo => photo.localId === id ? { ...photo, upload: filename } : photo));
  }

  return (
    <Paper withBorder radius='lg' p='md'>
      <Stack gap='xs'>
        <Title order={2} size='h3'>Photos</Title>
        <Text size='sm' c='dimmed'>The first photo appears in the library. Choose JPEG, PNG, WebP or GIF files up to 10 MiB each.</Text>
        <DropzoneUploader
          multiple
          networkMode='always'
          disabled={disabled}
          onQueued={queue}
          onUploaded={uploaded}
        >
          {({ statuses, onRemove, onRetry }) => (
            <Stack gap='sm'>
              {photos.map((photo, index) => {
                const entry = statuses.find(item => item.id === photo.localId);
                const number = index + 1;
                return (
                  <Group key={photo.id || photo.localId} gap='sm' onClick={event => event.stopPropagation()}>
                    <PlantThumbnail src={photo.url} alt={`Plant photo ${number}`} size={64} />
                    <Stack gap={4} flex='1 1 110px'>
                      <Text size='sm' fw={600}>{index === 0 ? 'Library thumbnail' : `Photo ${number}`}</Text>
                      {entry?.status === 'error'
                        ? (
                          <>
                            <Text role='alert' size='sm' c='red'>Upload failed. Retry or remove this photo before saving.</Text>
                            <Button type='button' size='compact-sm' variant='light' disabled={disabled} onClick={() => onRetry(entry)}>Retry upload</Button>
                          </>
                          )
                        : entry && <Text size='sm' role='status'>{photo.upload ? 'Ready to save' : 'Uploading…'}</Text>}
                    </Stack>
                    <Group gap={4} wrap='nowrap'>
                      <ActionIcon
                        type='button'
                        variant='subtle'
                        aria-label={`Move photo ${number} up`}
                        disabled={disabled || index === 0}
                        onClick={() => form.reorderListItem('photos', { from: index, to: index - 1 })}
                      >
                        <ArrowUp size={18} />
                      </ActionIcon>
                      <ActionIcon
                        type='button'
                        variant='subtle'
                        aria-label={`Move photo ${number} down`}
                        disabled={disabled || index === photos.length - 1}
                        onClick={() => form.reorderListItem('photos', { from: index, to: index + 1 })}
                      >
                        <ArrowDown size={18} />
                      </ActionIcon>
                      <ActionIcon
                        type='button'
                        variant='subtle'
                        color='red'
                        aria-label={`Remove photo ${number}`}
                        disabled={disabled}
                        onClick={() => {
                          if (entry) onRemove(entry);
                          form.removeListItem('photos', index);
                          form.clearFieldError('photos');
                        }}
                      >
                        <Trash2 size={18} />
                      </ActionIcon>
                    </Group>
                  </Group>
                );
              })}
              <Button type='button' variant='light' radius='md' disabled={disabled} leftSection={<Upload size={16} aria-hidden='true' />}>Choose or drop photos</Button>
            </Stack>
          )}
        </DropzoneUploader>
        {form.errors.photos && <Text size='sm' c='red' role='alert'>{form.errors.photos}</Text>}
      </Stack>
    </Paper>
  );
}
