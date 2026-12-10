import { useState } from 'react';
import { Box, Image, Text } from '@mantine/core';
import { Leaf } from 'lucide-react';

const PLACEHOLDER_STYLE = {
  border: '1px solid var(--mantine-color-gray-3)',
  backgroundColor: 'var(--mantine-color-gray-1)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

export function PlantThumbnail ({ src, alt = '' }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const showImage = Boolean(src && src !== failedSrc);

  return (
    <Box
      w={44}
      h={44}
      style={{
        ...PLACEHOLDER_STYLE,
        flexShrink: 0,
        borderRadius: 'var(--mantine-radius-sm)',
        overflow: 'hidden',
      }}
    >
      {showImage
        ? <Image src={src} alt={alt} w={44} h={44} fit='cover' loading='lazy' onError={() => setFailedSrc(src)} />
        : <Leaf size={18} color='var(--mantine-color-gray-6)' aria-hidden='true' />}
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
        role='img'
        aria-label='Photo unavailable'
        style={{ ...PLACEHOLDER_STYLE, borderRadius: 'var(--mantine-radius-md)' }}
      >
        <Text size='sm' c='dimmed'>Photo unavailable</Text>
      </Box>
    );
  }

  return <Image src={src} alt={alt} w={220} h={165} radius='md' fit='cover' loading='lazy' onError={() => setFailedSrc(src)} />;
}
