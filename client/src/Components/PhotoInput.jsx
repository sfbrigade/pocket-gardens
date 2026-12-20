import { Box, Button, CloseButton, Image, Input, Loader, Text } from '@mantine/core';
import { useUncontrolled } from '@mantine/hooks';

import { errorMessage } from 'src/api-error';
import DropzoneUploader from './DropzoneUploader';
import classes from './PhotoInput.module.css';

function PhotoInput ({ children, description, disabled, error, id, label, onChange, defaultValue, value, valueUrl, onQueued, onStatusChange }) {
  const [_value, handleChange] = useUncontrolled({
    value,
    defaultValue,
    finalValue: '',
    onChange,
  });

  function onRemoved () {
    handleChange('');
  }

  return (
    <Input.Wrapper label={label} description={description} error={error}>
      <Input renderRoot={(props) => (
        <Box h='auto' {...props}>
          <DropzoneUploader
            id={id}
            multiple={false}
            onQueued={onQueued}
            onStatusChange={([entry]) => onStatusChange?.(entry?.status ?? null)}
            disabled={disabled || !!_value}
            onRemoved={onRemoved}
            onUploaded={({ filename }) => handleChange(filename)}
          >
            {({ statuses: [entry], onRemove, onRetry }) => {
              if (!entry && !_value) {
                return children || <Text className={classes.clickable} inherit={false} fz='sm' my='sm'>Drag-and-drop a photo file here, or click here to browse and select a file. JPEG, PNG, WebP or GIF, up to 10 MiB.</Text>;
              }
              const preview = entry?.file.preview ?? valueUrl;
              const uploading = entry?.status === 'uploading';
              return (
                <Box className={classes.preview} mod={{ uploading }}>
                  {preview ? <Image src={preview} alt={entry ? '' : 'Uploaded photo'} /> : <Text p='md'>Photo uploaded and attached.</Text>}
                  <CloseButton
                    disabled={disabled} aria-label='Remove photo' className={classes.remove}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (entry) onRemove(entry);
                      else onRemoved();
                    }}
                  />
                  {uploading && (
                    <>
                      <Loader className={classes.spinner} />
                      <Text role='status' size='sm'>Uploading photo…</Text>
                    </>
                  )}
                  {entry?.status === 'error' && (
                    <Box p='xs'>
                      <Text c='red' role='alert'>{errorMessage(entry.error, 'Photo upload failed.')}</Text>
                      <Button disabled={disabled} type='button' size='xs' onClick={(event) => { event.stopPropagation(); onRetry(entry); }}>Retry upload</Button>
                    </Box>
                  )}
                </Box>
              );
            }}
          </DropzoneUploader>
        </Box>
      )}
      />
    </Input.Wrapper>
  );
}

export default PhotoInput;
