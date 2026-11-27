import { Alert, Button, Container, Group, Loader, Stack } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { QRCodeSVG } from 'qrcode.react';
import { Link, useParams } from 'react-router';

import { isUnavailableGarden, plotQueryOptions } from '../plots';
import { publicPlotPath, usePublicPlotUrl } from './plot-links';
import './PlotSign.css';

export default function PlotSign () {
  useHead({
    title: 'Print garden sign',
    style: [{ textContent: '@page { margin: 0; }' }],
  });
  const { plotId } = useParams();
  const mounted = useMounted();
  const { data, error, isPending, isError, isFetching, refetch } = useQuery({
    ...plotQueryOptions(plotId),
    enabled: mounted,
    retry: false,
  });
  const unavailable = isUnavailableGarden(error);
  const plot = unavailable ? undefined : data;
  const url = usePublicPlotUrl(plot?.id);
  const gardenName = plot?.['Pocket Garden Name'] || 'Pocket garden';
  const address = plot?.['Street City Address (for Maps)'] || plot?.['Street Address'];
  const ready = plot && url;

  return (
    <Container size='sm' className='garden-sign-page'>
      <Stack>
        <Group className='garden-sign-actions' justify='space-between'>
          <Button component={Link} variant='subtle' to={unavailable ? '/' : publicPlotPath(plot?.id || plotId)}>
            {unavailable ? 'Back to map' : 'Back to garden'}
          </Button>
          {ready && <Button onClick={() => window.print()}>Print</Button>}
        </Group>
        {isPending && <Loader aria-label='Loading garden details' />}
        {isError && (unavailable
          ? <Alert color='red' role='alert'>This garden link is unavailable.</Alert>
          : (
            <Alert color='red' role='alert' title='Unable to load garden'>
              <Button variant='subtle' loading={isFetching} onClick={() => refetch()}>Try again</Button>
            </Alert>
            ))}
        {ready && (
          <article className='garden-sign'>
            <h1>{gardenName}</h1>
            {address && <p className='garden-sign-address'>{address}</p>}
            <QRCodeSVG value={url} title='QR code for this garden' role='img' size={288} level='M' marginSize={4} boostLevel={false} />
            <p className='garden-sign-caption'>Scan to view this garden</p>
          </article>
        )}
      </Stack>
    </Container>
  );
}
