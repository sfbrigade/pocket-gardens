import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Drawer, Group, Paper, Stack, Tabs } from '@mantine/core';
import { useMediaQuery, useMounted } from '@mantine/hooks';
import { useHead } from '@unhead/react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from 'react-router';

import Api from './Api';
import { ExploreGardenList, ExploreResultStatus, ExploreToolbar } from './Components/ExploreResults';
import GardenMap from './Components/GardenMap';
import PlotDetails from './Plots/PlotDetails';
import PlotHeader from './Plots/PlotHeader';
import PlotLoadStatus from './Plots/PlotLoadStatus';
import MaintenanceHistory from './Maintenance/MaintenanceHistory';
import { isReservedPlotId, isUnavailableGarden, plotQueryOptions, publicPlotPath } from './plots';
import { exploreBackLink, exploreLinkOptions, exploreOrigin, exploreParams, explorePath, exploreQueryOptions, plainLinkClick, readExploreSnapshot, returnToExplore, saveExploreSnapshot } from './explore';
import { isMapPosition } from './map-location';

export default function Home ({ unavailableLink = false }) {
  useHead({ title: 'Pocket Gardens' });
  const mounted = useMounted();
  const mobile = useMediaQuery('(max-width: 48em)', false);
  const { plotId } = useParams();
  const invalidLink = unavailableLink || isReservedPlotId(plotId);
  const navigate = useNavigate();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const activeTab = search.get('tab') === 'updates' ? 'updates' : 'info';
  const showGardenPanel = !!plotId || unavailableLink;
  const navigationState = mounted ? location.state : null;
  const origin = useMemo(() => exploreOrigin(navigationState), [navigationState]);
  const showExplore = !showGardenPanel || (!!origin && !navigationState?.created);
  const currentExplore = exploreParams(showGardenPanel ? origin?.path.slice(1) : location.search);
  const { query, view, area, page } = currentExplore;
  const filtered = !!(query || area);
  const exploreUrl = explorePath(currentExplore);
  const entryKey = showGardenPanel ? origin?.key : navigationState?.exploreEntry || `${location.key}${location.search}`;
  const mapSnapshotKey = filtered ? `map:${entryKey}` : 'map:browse';
  const exploreReturn = useMemo(() => {
    if (showGardenPanel) return origin;
    return { key: entryKey, path: exploreUrl, backSteps: 1 };
  }, [showGardenPanel, origin, entryKey, exploreUrl]);
  const resultsRef = useRef(null);
  const detailsRef = useRef(null);
  const [drawerMounted, setDrawerMounted] = useState(false);
  const trackDrawer = useCallback((element) => setDrawerMounted(Boolean(element)), []);
  // The drawer can retain focus until its closing transition removes the content.
  const focusId = useMemo(() => !mounted || showGardenPanel || drawerMounted ? null : readExploreSnapshot(entryKey).focusId, [mounted, showGardenPanel, drawerMounted, entryKey]);
  const showResults = showExplore && (filtered || view === 'list');
  const results = useQuery({ ...exploreQueryOptions(currentExplore), enabled: mounted && showResults });
  const resultPlots = results.data?.plots;
  const mappable = useMemo(() => resultPlots?.filter((garden) => isMapPosition({ latitude: garden.Latitude, longitude: garden.Longitude })), [resultPlots]);

  const plotLink = useCallback((id) => {
    const to = publicPlotPath(id);
    if (!exploreReturn) return { to };
    return {
      to,
      replace: showGardenPanel,
      state: { exploreReturn },
      onClick: (event, { scrollTop, camera } = {}) => {
        if (!plainLinkClick(event)) return;
        const snapshot = { focusId: id };
        if (scrollTop !== undefined) snapshot.scrollTop = scrollTop;
        saveExploreSnapshot(exploreReturn.key, snapshot);
        if (camera) {
          const previous = readExploreSnapshot(mapSnapshotKey).camera;
          saveExploreSnapshot(mapSnapshotKey, { camera: { ...previous, ...camera } });
        }
      },
    };
  }, [showGardenPanel, exploreReturn, mapSnapshotKey]);

  const restoreFocus = useCallback((element) => {
    if (!element || !readExploreSnapshot(entryKey).focusId) return;
    if (document.activeElement === document.body || document.activeElement === resultsRef.current) {
      element.focus({ preventScroll: true });
    }
    saveExploreSnapshot(entryKey, { focusId: null });
  }, [entryKey]);

  useLayoutEffect(() => {
    if (focusId && document.activeElement === document.body) resultsRef.current?.focus({ preventScroll: true });
  }, [entryKey, focusId]);

  useLayoutEffect(() => {
    if (mounted && showGardenPanel && !mobile) detailsRef.current?.focus({ preventScroll: true });
  }, [mounted, showGardenPanel, mobile, location.pathname]);

  function changeExplore (patch, replace = false) {
    const path = explorePath({ ...currentExplore, ...patch });
    if (path === `${location.pathname}${location.search}`) return;
    navigate(path, replace ? { replace, state: { exploreEntry: entryKey } } : undefined);
  }

  function selectArea (area) {
    resultsRef.current?.focus({ preventScroll: true });
    changeExplore({ area, page: 1, view: area ? 'list' : view });
  }

  const createOptions = showGardenPanel ? exploreLinkOptions(origin) : { state: { exploreReturn } };
  function selectTab (tab) {
    if (tab === 'updates') search.set('tab', tab);
    else search.delete('tab');
    navigate({ pathname: location.pathname, search: search.toString(), hash: location.hash }, { replace: true, state: location.state });
  }
  const { data: capabilities } = useQuery({ queryKey: ['plots', 'capabilities'], queryFn: ({ signal }) => Api.plots.capabilities(signal).then(({ data }) => data), enabled: mounted });
  const plotQuery = useQuery({
    ...plotQueryOptions(plotId),
    enabled: mounted && !!plotId && !invalidLink,
    retry: (attempt, failure) => !isUnavailableGarden(failure) && attempt < 1,
  });
  const unavailable = invalidLink || isUnavailableGarden(plotQuery.error);
  const plot = unavailable ? undefined : plotQuery.data;
  const panel = (
    <Stack ref={mobile ? trackDrawer : undefined}>
      <Group justify='space-between'>
        <Button component={Link} {...exploreBackLink(navigate, origin)} variant='subtle'>{origin ? 'Back to results' : 'Back to map'}</Button>
        {capabilities?.canCreatePlot && <Button component={Link} to='/plots/new' {...createOptions} color='green' autoContrast>Create a garden</Button>}
      </Group>
      {navigationState?.created && <Alert color='green' role='status'>Garden created. It is saved and on the map.</Alert>}
      {navigationState?.edited && <Alert color='green' role='status'>Garden details saved.</Alert>}
      <PlotLoadStatus query={plotQuery} unavailable={unavailable} />
      {plot && (
        <>
          <PlotHeader key={plot.id} plot={plot} />
          <Tabs keepMounted={false} value={activeTab} onChange={selectTab}>
            <Tabs.List aria-label='Garden details'><Tabs.Tab value='info'>Info</Tabs.Tab><Tabs.Tab value='updates'>Updates</Tabs.Tab></Tabs.List>
            <Tabs.Panel value='info' pt='md'><PlotDetails plot={plot} /></Tabs.Panel>
            <Tabs.Panel value='updates' pt='md'><MaintenanceHistory plot={plot} /></Tabs.Panel>
          </Tabs>
        </>
      )}
    </Stack>
  );
  return (
    <Box className='explore-page'>
      {!showGardenPanel && (
        <ExploreToolbar
          query={query} view={view}
          onSearch={(value) => changeExplore({ query: value, area: undefined, page: 1 })}
          onView={(nextView) => { if (nextView !== view) changeExplore({ view: nextView }, true); }}
          onClearArea={area ? () => selectArea(undefined) : undefined}
          createProps={capabilities?.canCreatePlot ? { to: '/plots/new', ...createOptions } : undefined}
        />
      )}
      <Box className='explore-body'>
        {showGardenPanel && !mobile && <Paper component='aside' ref={detailsRef} tabIndex={-1} withBorder p='md' className='explore-details' aria-label='Garden details'>{panel}</Paper>}
        <Box ref={resultsRef} className='explore-content' tabIndex={-1} role='region' aria-label='Explore gardens'>
          {showResults && (
            <ExploreResultStatus
              search={query} area={area} page={page} results={results} unmapped={view === 'map' && resultPlots ? resultPlots.length - mappable.length : 0}
              onPage={showGardenPanel ? undefined : (value) => changeExplore({ page: value })}
            />
          )}
          {showExplore && view === 'list'
            ? <ExploreGardenList plots={resultPlots} entryKey={entryKey} active={!showGardenPanel} plotLink={plotLink} focusId={focusId} restoreFocus={restoreFocus} />
            : (
              <Box className='explore-map-frame'>
                <GardenMap
                  selectedPlot={plot} viewportPlotId={activeTab === 'updates' ? plot?.id : undefined} plotLink={plotLink} focusId={focusId} restoreFocus={restoreFocus}
                  searchPlots={showExplore && filtered ? mappable ?? null : undefined}
                  cameraKey={showGardenPanel ? undefined : mapSnapshotKey}
                  onListArea={!showGardenPanel && !query ? selectArea : undefined}
                  onCreatePlot={capabilities?.canCreatePlot ? (position) => navigate('/plots/new', { ...createOptions, state: { ...createOptions.state, mapPosition: position } }) : undefined}
                />
              </Box>
              )}
        </Box>
      </Box>
      {mobile && <Drawer opened={showGardenPanel} onClose={() => returnToExplore(navigate, origin)} returnFocus={false} position='bottom' size='70%' title='Garden details' closeButtonProps={{ 'aria-label': 'Close garden details' }}>{panel}</Drawer>}
    </Box>
  );
}
