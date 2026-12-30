import { useState } from 'react';
import { Center, Image, Text } from '@mantine/core';
import { Leaf } from 'lucide-react';
import Api from 'src/Api';
import classes from './PlantPhoto.module.css';

function FallbackPhoto ({ src, alt, width, height, fallback, fallbackPadding, thumbnail }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const showImage = Boolean(src && src !== failedSrc);

  return (
    <Center
      w={width}
      h={height}
      p={showImage ? undefined : fallbackPadding}
      bg='var(--garden-tint)'
      bd={showImage ? '1px solid var(--mantine-color-default-border)' : '1px dashed var(--mantine-color-default-border)'}
      bdrs='md'
      flex={thumbnail ? '0 0 auto' : undefined}
      className={classes.photo}
    >
      {showImage
        ? (
            <Image
              src={Api.assets.variantUrl(src, thumbnail ? 160 : 640)}
              alt={alt}
              w='100%'
              h='100%'
              width={width}
              height={height}
              fit='cover'
              loading='lazy'
              decoding='async'
              onError={() => setFailedSrc(src)}
            />
          )
        : fallback}
    </Center>
  );
}

export function PlantThumbnail ({ src, alt = '', size = 44 }) {
  return (
    <FallbackPhoto
      src={src}
      alt={alt}
      width={size}
      height={size}
      thumbnail
      fallback={<Leaf size={Math.round(size * 0.42)} color='var(--mantine-color-dimmed)' aria-hidden='true' />}
    />
  );
}

export function PlantDetailPhoto ({ src, alt }) {
  return (
    <FallbackPhoto
      src={src}
      alt={alt}
      width={220}
      height={165}
      fallbackPadding='sm'
      fallback={<Text size='sm' c='dimmed' fs='italic'>Photo unavailable</Text>}
    />
  );
}
