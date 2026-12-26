import { useAuthContext } from 'src/AuthContext';
import { Button, Container, Group, Stack } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { useHead } from '@unhead/react';
import { QRCodeSVG } from 'qrcode.react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import classes from './PlotSign.module.css';

import { isReservedPlotId, plotAddress, plotDisplayName, plotQueryOptions, publicPlotPath, publicPlotUrl } from '../plots';
import { exploreBackLink, exploreOrigin, gardenReturnOptions } from '../explore';
import PlotLoadStatus from './PlotLoadStatus';

export default function PlotSign () {
  useHead({
    title: 'Print garden sign',
    // A stylesheet-level @page would remove margins on other routes too.
    style: [{ textContent: '@page { margin: 0; }' }],
  });
  const { plotId } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const invalidLink = isReservedPlotId(plotId);
  const mounted = useMounted();
  const { user, isPending } = useAuthContext();
  const navigationState = mounted ? state : null;
  const origin = exploreOrigin(navigationState);
  const plotQuery = useQuery({
    ...plotQueryOptions(plotId, user?.id),
    enabled: mounted && !isPending && !invalidLink,
    retry: false,
  });
  const unavailable = invalidLink || plotQuery.data === null;
  const plot = isPending || unavailable ? undefined : plotQuery.data;
  const url = publicPlotUrl(plot?.id);
  const address = plot && plotAddress(plot);
  const backLink = unavailable
    ? exploreBackLink(navigate, origin)
    : { to: publicPlotPath(plot?.id || plotId, navigationState?.gardenTab), ...gardenReturnOptions(navigationState) };

  return (
    <Container size='sm' className={classes.signPage}>
      <Stack>
        <Stack className={classes.signControls}>
          <Group justify='space-between'>
            <Button component={Link} variant='subtle' {...backLink}>
              {unavailable ? origin ? 'Back to results' : 'Back to map' : 'Back to garden'}
            </Button>
            {url && <Button onClick={() => window.print()}>Print</Button>}
          </Group>
          <PlotLoadStatus query={plotQuery} unavailable={unavailable} />
        </Stack>
        {url && (
          <article data-garden-sign className={classes.sign}>
            <h1>{plotDisplayName(plot)}</h1>
            {plot.displayId && <p className={classes.signId}>{plot.displayId}</p>}
            {address && <p className={classes.signAddress}>{address}</p>}
            <QRCodeSVG value={url} title='QR code for this garden' role='img' size={288} level='M' marginSize={4} />
            <p className={classes.signCaption}>{plot.displayId ? `Scan or search ${plot.displayId}` : 'Scan to view this garden'}</p>
          </article>
        )}
      </Stack>
    </Container>
  );
}
