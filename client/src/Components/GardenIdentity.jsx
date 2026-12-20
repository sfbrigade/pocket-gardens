import { Badge, Box, Image, Text } from '@mantine/core';
import { Leaf } from 'lucide-react';
import { useState } from 'react';
import { plotAddress, plotDisplayName, plotStageLabel } from '../plots';
import classes from './GardenIdentity.module.css';

export function GardenStageBadge ({ stage }) {
  return <Badge className={classes.stage} data-stage={stage}>{plotStageLabel(stage)}</Badge>;
}

export function GardenPhoto ({ photo, hero = false, alt = '' }) {
  const [failedPhoto, setFailedPhoto] = useState();
  const showPhoto = Boolean(photo && photo !== failedPhoto);
  return (
    <Box data-garden-photo className={classes.photo} data-hero={hero || undefined}>
      {showPhoto
        ? <Image src={photo} alt={alt} loading={hero ? 'eager' : 'lazy'} onError={() => setFailedPhoto(photo)} />
        : hero
          ? <Leaf size={30} role='img' aria-label={photo ? 'Garden photo unavailable' : 'No garden photo recorded yet'} />
          : <Leaf size={20} aria-hidden='true' />}
    </Box>
  );
}

export default function GardenIdentity ({ plot, preview = false }) {
  const name = plotDisplayName(plot);
  const locator = plot['Location Description'];
  const address = plotAddress(plot);
  return (
    <div className={classes.summary} data-preview={preview || undefined}>
      <GardenPhoto photo={plot.Photos?.[0]} />
      <div className={classes.summaryCopy}>
        {preview ? <h3 className={classes.summaryName}>{name}</h3> : <span className={classes.summaryName}>{name}</span>}
        <div className={classes.summaryMeta}>
          <Text component='span' className={classes.id}>{plot.id}</Text>
          <GardenStageBadge stage={plot.stage} />
        </div>
        {address && <Text component='span' c='dimmed' lineClamp={2} className={classes.summaryLocation}>{address}</Text>}
        {locator && locator !== address && <Text component='span' c='dimmed' lineClamp={2} className={classes.summaryLocation}><strong>Look for</strong> {locator}</Text>}
      </div>
    </div>
  );
}
