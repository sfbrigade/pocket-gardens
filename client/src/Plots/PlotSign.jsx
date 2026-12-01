import { Button, Container, Group, Stack } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { QRCodeSVG } from 'qrcode.react';
import { Link, useLocation, useParams } from 'react-router';

import { isReservedPlotId, isUnavailableGarden, plotAddress, plotDisplayName, plotQueryOptions, publicPlotPath, publicPlotUrl } from '../plots';
import { exploreOrigin, nestedExploreState } from '../explore';
import PlotLoadStatus from './PlotLoadStatus';
import './PlotSign.css';

export default function PlotSign () {
  useHead({
    title: 'Print garden sign',
    style: [{ textContent: '@page { margin: 0; }' }],
  });
  const { plotId } = useParams();
  const { state } = useLocation();
  const origin = exploreOrigin(state);
  const invalidLink = isReservedPlotId(plotId);
  const mounted = useMounted();
  const plotQuery = useQuery({
    ...plotQueryOptions(plotId),
    enabled: mounted && !invalidLink,
    retry: false,
  });
  const unavailable = invalidLink || isUnavailableGarden(plotQuery.error);
  const plot = unavailable ? undefined : plotQuery.data;
  const url = publicPlotUrl(plot?.id);
  const address = plot && plotAddress(plot);

  return (
    <Container size='sm' className='garden-sign-page'>
      <Stack>
        <Stack className='garden-sign-controls'>
          <Group justify='space-between'>
            <Button component={Link} variant='subtle' to={unavailable ? origin?.path ?? '/' : publicPlotPath(plot?.id || plotId)} state={unavailable ? (origin && { exploreEntry: origin.key }) : nestedExploreState(state)}>
              {unavailable ? origin ? 'Back to results' : 'Back to map' : 'Back to garden'}
            </Button>
            {url && <Button onClick={() => window.print()}>Print</Button>}
          </Group>
          <PlotLoadStatus query={plotQuery} unavailable={unavailable} />
        </Stack>
        {url && (
          <article className='garden-sign'>
            <h1>{plotDisplayName(plot)}</h1>
            {address && <p className='garden-sign-address'>{address}</p>}
            <QRCodeSVG value={url} title='QR code for this garden' role='img' size={288} level='M' marginSize={4} />
            <p className='garden-sign-caption'>Scan to view this garden</p>
          </article>
        )}
      </Stack>
    </Container>
  );
}
