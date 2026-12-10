import { useState } from 'react';
import { Center, Image, Text } from '@mantine/core';
import { Leaf } from 'lucide-react';

export function PlantThumbnail ({ src, alt = '', size = 44 }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const showImage = Boolean(src && src !== failedSrc);

  return (
    <Center
      w={size}
      h={size}
      bg='var(--garden-tint)'
      bd={showImage ? '1px solid var(--mantine-color-default-border)' : '1px dashed var(--mantine-color-default-border)'}
      bdrs='md'
      style={{ flexShrink: 0, overflow: 'hidden' }}
    >
      {showImage
        ? <Image src={src} alt={alt} w={size} h={size} fit='cover' loading='lazy' onError={() => setFailedSrc(src)} />
        : <Leaf size={Math.round(size * 0.42)} color='var(--mantine-color-dimmed)' aria-hidden='true' />}
    </Center>
  );
}

export function PlantDetailPhoto ({ src, alt }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const showImage = Boolean(src && src !== failedSrc);

  if (!showImage) {
    return (
      <Center
        w={220}
        h={165}
        p='sm'
        bg='var(--garden-tint)'
        bd='1px dashed var(--mantine-color-default-border)'
        bdrs='md'
      >
        <Text size='sm' c='dimmed' fs='italic'>Photo unavailable</Text>
      </Center>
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
      bd='1px solid var(--mantine-color-default-border)'
      onError={() => setFailedSrc(src)}
    />
  );
}
