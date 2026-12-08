import { Badge, Box, Image, Text } from '@mantine/core';
import { useState } from 'react';
import { plotAddress, plotDisplayName, plotStageLabel } from '../plots';

export function GardenStageBadge ({ stage }) {
  return <Badge className='garden-stage' variant='light' autoContrast={false} data-stage={stage}>{plotStageLabel(stage)}</Badge>;
}

export function GardenPhoto ({ photo, hero = false, alt = '' }) {
  const [failedPhoto, setFailedPhoto] = useState();
  const showPhoto = Boolean(photo && photo !== failedPhoto);
  return (
    <Box className='garden-photo' data-hero={hero || undefined}>
      {showPhoto
        ? <Image src={photo} alt={alt} loading={hero ? 'eager' : 'lazy'} onError={() => setFailedPhoto(photo)} />
        : <span className='garden-leaf' role={hero ? 'img' : undefined} aria-label={hero ? (photo ? 'Garden photo unavailable' : 'No garden photo recorded yet') : undefined} aria-hidden={!hero || undefined} />}
    </Box>
  );
}

export default function GardenIdentity ({ plot, preview = false }) {
  const name = plotDisplayName(plot);
  const locator = plot['Location Description'];
  const address = plotAddress(plot);
  const photo = plot.Photos?.[0];
  return (
    <div className='garden-summary'>
      <GardenPhoto photo={photo ? `${photo}?variant=thumbnail` : undefined} />
      <div className='garden-summary-copy'>
        {preview ? <h3 className='garden-summary-name'>{name}</h3> : <span className='garden-summary-name'>{name}</span>}
        <div className='garden-summary-meta'>
          <Text component='span' className='garden-id'>{plot.id}</Text>
          <GardenStageBadge stage={plot.stage} />
        </div>
        {address && <Text component='span' className='garden-summary-location'>{address}</Text>}
        {locator && locator !== address && <Text component='span' className='garden-summary-location'><strong>Look for</strong> {locator}</Text>}
      </div>
    </div>
  );
}
