import { Badge, Center, Flex, Group, Image, Stack, Text, Title } from '@mantine/core';
import { Leaf } from 'lucide-react';
import { useState } from 'react';
import { formatDistance } from 'src/map-location';
import Api from 'src/Api';
import { plotAddress, plotDisplayName, plotStageLabel } from '../plots';
import classes from './GardenIdentity.module.css';

const stageBadgeColors = {
  active: { bg: 'var(--garden-accent-soft)', c: 'var(--garden-accent-deep)' },
  potential: { bg: 'var(--garden-stage-potential-bg)', c: 'var(--garden-stage-potential-color)' },
  preparing: { bg: 'var(--garden-stage-preparing-bg)', c: 'var(--garden-stage-preparing-color)' },
};

export function GardenId ({ children, component }) {
  if (!children) return null;
  return <Text component={component} ff='monospace' fz='0.8125rem' c='dimmed' className={classes.id}>{children}</Text>;
}

export function GardenStageBadge ({ stage }) {
  const colors = stageBadgeColors[stage] ?? { bg: 'var(--garden-tint)', c: 'var(--garden-muted)' };
  return <Badge data-stage={stage} {...colors}>{plotStageLabel(stage)}</Badge>;
}

export function GardenPhoto ({ photo, hero = false, compact = false, alt = '' }) {
  const [failedPhoto, setFailedPhoto] = useState();
  const showPhoto = Boolean(photo && photo !== failedPhoto);
  const size = compact ? 44 : 56;
  return (
    <Center
      component='span'
      data-garden-photo
      w={hero ? '100%' : size}
      h={hero ? 190 : size}
      flex={hero ? undefined : `0 0 ${size}px`}
      bdrs={hero ? 0 : 'md'}
      bg='var(--garden-tint)'
      c='var(--garden-accent)'
      className={classes.photo}
    >
      {showPhoto
        ? (
            <Image
              src={Api.assets.variantUrl(photo, hero ? 640 : 160)}
              alt={alt}
              w='100%'
              h='100%'
              width={hero ? undefined : size}
              height={hero ? undefined : size}
              fit='cover'
              loading={hero ? 'eager' : 'lazy'}
              decoding='async'
              onError={() => setFailedPhoto(photo)}
            />
          )
        : hero
          ? <Leaf size={30} opacity={0.7} role='img' aria-label={photo ? 'Garden photo unavailable' : 'No reference photo recorded yet'} />
          : <Leaf size={20} aria-hidden='true' />}
    </Center>
  );
}

export default function GardenIdentity ({ plot, preview = false, notice }) {
  const name = plotDisplayName(plot);
  const locator = plot['Location Description'];
  const address = plotAddress(plot);
  const distance = !preview ? formatDistance(plot.distanceMetres) : undefined;
  return (
    <Group align='flex-start' wrap='nowrap' gap={12} miw={0}>
      <GardenPhoto photo={plot.Photos?.[0]} compact={preview} />
      <Stack gap={6} miw={0} lh={1.35}>
        {preview
          ? <Title order={3} ff='var(--garden-display-font)' fw={650} fz='1.2rem' lh={1.15}>{name}</Title>
          : <Text component='span' fw={700}>{name}</Text>}
        <Flex align='center' wrap='wrap' rowGap={5} columnGap={8}>
          <GardenId component='span'>{plot.displayId}</GardenId>
          <GardenStageBadge stage={plot.stage} />
          {preview && plot.locationConfirmed === false && <Text component='span' fz='0.8125rem' fw={600}>Location unconfirmed</Text>}
          {distance && <Text component='span' size='sm' fw={600}>{distance}</Text>}
        </Flex>
        {notice && <Text size='sm'>{notice}</Text>}
        {address && <Text component='span' c='dimmed' fz='0.8125rem' lineClamp={2} className={classes.wrap}>{address}</Text>}
        {locator && locator !== address && <Text component='span' c='dimmed' fz='0.8125rem' lineClamp={2} className={classes.wrap}><strong>Look for</strong> {locator}</Text>}
      </Stack>
    </Group>
  );
}
