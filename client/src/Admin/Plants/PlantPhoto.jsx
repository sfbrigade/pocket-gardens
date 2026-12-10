import { useState } from 'react';
import { Box, Image, Text } from '@mantine/core';
import { Leaf } from 'lucide-react';

function placeholderStyle (hasPhoto) {
  return {
    border: `1px ${hasPhoto ? 'solid var(--garden-line-soft)' : 'dashed var(--garden-line)'}`,
    backgroundColor: 'var(--garden-tint)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  };
}

export function PlantThumbnail ({ src, alt = '', size = 44 }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const showImage = Boolean(src && src !== failedSrc);

  return (
    <Box
      w={size}
      h={size}
      style={{
        ...placeholderStyle(showImage),
        flexShrink: 0,
        borderRadius: 'var(--mantine-radius-md)',
        overflow: 'hidden',
      }}
    >
      {showImage
        ? <Image src={src} alt={alt} w={size} h={size} fit='cover' loading='lazy' onError={() => setFailedSrc(src)} />
        : <Leaf size={Math.round(size * 0.42)} color='var(--garden-muted)' aria-hidden='true' />}
    </Box>
  );
}

export function PlantDetailPhoto ({ src, alt }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const showImage = Boolean(src && src !== failedSrc);

  if (!showImage) {
    return (
      <Box
        w={220}
        h={165}
        p='sm'
        style={{ ...placeholderStyle(false), borderRadius: 'var(--mantine-radius-md)' }}
      >
        <Text size='sm' className='plant-library-unknown'>Photo unavailable</Text>
      </Box>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      w={220}
      h={165}
      radius='md'
      fit='cover'
      loading='lazy'
      style={{ border: '1px solid var(--garden-line-soft)' }}
      onError={() => setFailedSrc(src)}
    />
  );
}
