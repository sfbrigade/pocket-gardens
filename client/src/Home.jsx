import { useCallback, useEffect, useMemo, useRef } from 'react';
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
import { isReservedPlotId, isUnavailableGarden, plotQueryOptions } from './plots';
import { exploreOrigin, exploreParams, explorePath, exploreQueryOptions, nestedExploreState, plainLinkClick, readExploreSnapshot, returnToExplore, saveExploreSnapshot } from './explore';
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
  const origin = useMemo(() => exploreOrigin(location.state), [location.state]);
  const showExplore = !showGardenPanel || (!!origin && !location.state?.created);
  const currentExplore = exploreParams(showGardenPanel ? origin?.path.slice(1) : location.search);
  const { query, view, page } = currentExplore;
  const entryKey = showGardenPanel ? origin?.key : location.state?.exploreEntry || `${location.key}${location.search}`;
  const originPath = explorePath(currentExplore);
  const nestedState = nestedExploreState(location.state);
  const resultsRef = useRef(null);
  const useResults = showExplore && (!!query || view === 'list');
  const results = useQuery({ ...exploreQueryOptions(currentExplore), enabled: mounted && useResults });
  const resultPlots = results.data?.plots;
  const mappable = useMemo(() => resultPlots?.filter((garden) => isMapPosition({ latitude: garden.Latitude, longitude: garden.Longitude })), [resultPlots]);

  const plotLink = useCallback((id) => {
    if (!showGardenPanel) {
      return {
        state: { exploreReturn: { key: entryKey, path: originPath, canPop: true } },
        onClick: (event) => {
          if (plainLinkClick(event)) saveExploreSnapshot(entryKey, { focusId: id });
        },
      };
    }
    if (origin) return { state: { exploreReturn: origin }, replace: true };
  }, [showGardenPanel, origin, originPath, entryKey]);

  useEffect(() => {
    if (showGardenPanel) return;
    const focusId = readExploreSnapshot(entryKey).focusId;
    const container = resultsRef.current;
    if (!focusId || !container) return;
    const initialFocus = document.activeElement;
    function focusResult () {
      const result = [...container.querySelectorAll('[data-explore-result]')].find((element) => element.dataset.exploreResult === focusId);
      if (!result) return false;
      if (document.activeElement === initialFocus || document.activeElement === document.body) result.focus({ preventScroll: true });
      saveExploreSnapshot(entryKey, { focusId: null });
      return true;
    }
    if (focusResult()) return;
    const observer = new window.MutationObserver(() => {
      if (focusResult()) {
        observer.disconnect();
        clearTimeout(timer);
      }
    });
    observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-explore-result'] });
    const timer = setTimeout(() => {
      observer.disconnect();
      saveExploreSnapshot(entryKey, { focusId: null });
      if (document.activeElement === initialFocus || document.activeElement === document.body) container.focus({ preventScroll: true });
    }, 3000);
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [entryKey, location, showGardenPanel]);

  function changeExplore (patch, replace = false) {
    const path = explorePath({ ...currentExplore, ...patch });
    if (path === `${location.pathname}${location.search}`) return;
    navigate(path, replace ? { replace, state: { exploreEntry: entryKey } } : undefined);
  }

  const closeDetails = () => returnToExplore(navigate, origin);
  const createState = showGardenPanel ? nestedState : { exploreReturn: { key: entryKey, path: originPath, canPop: true } };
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
    <Stack>
      <Group justify='space-between'>
        <Button
          component={Link} to={origin?.path ?? '/'} variant='subtle' onClick={(event) => {
            if (!origin || !plainLinkClick(event)) return;
            event.preventDefault();
            closeDetails();
          }}
        >{origin ? 'Back to results' : 'Back to map'}
        </Button>
        {capabilities?.canCreatePlot && <Button component={Link} to='/plots/new' state={createState} color='green'>Create a garden</Button>}
      </Group>
      {location.state?.created && <Alert color='green' role='status'>Garden created. It is saved and on the map.</Alert>}
      {location.state?.edited && <Alert color='green' role='status'>Garden details saved.</Alert>}
      <PlotLoadStatus query={plotQuery} unavailable={unavailable} />
      {plot && (
        <>
          <PlotHeader key={plot.id} plot={plot} navigationState={nestedState} />
          <Tabs keepMounted={false} value={activeTab} onChange={selectTab}>
            <Tabs.List aria-label='Garden details'><Tabs.Tab value='info'>Info</Tabs.Tab><Tabs.Tab value='updates'>Updates</Tabs.Tab></Tabs.List>
            <Tabs.Panel value='info' pt='md'><PlotDetails plot={plot} navigationState={nestedState} /></Tabs.Panel>
            <Tabs.Panel value='updates' pt='md'><MaintenanceHistory plot={plot} navigationState={nestedState} /></Tabs.Panel>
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
          onSearch={(value) => changeExplore({ query: value, page: 1 })}
          onView={(value) => changeExplore({ view: value }, true)}
          createProps={capabilities?.canCreatePlot ? { to: '/plots/new', state: createState } : undefined}
        />
      )}
      <Box className='explore-body'>
        {showGardenPanel && !mobile && <Paper component='aside' withBorder p='md' className='explore-details' aria-label='Garden details'>{panel}</Paper>}
        <Box ref={resultsRef} className='explore-content' tabIndex={-1} role='region' aria-label='Explore gardens'>
          {useResults && (
            <ExploreResultStatus
              search={query} page={page} results={results} unmapped={view === 'map' && resultPlots ? resultPlots.length - mappable.length : 0}
              onPage={showGardenPanel ? undefined : (value) => changeExplore({ page: value })}
            />
          )}
          {showExplore && view === 'list'
            ? <ExploreGardenList plots={resultPlots} entryKey={entryKey} active={!showGardenPanel} plotLink={plotLink} />
            : (
              <Box className='explore-map-frame'>
                <GardenMap
                  selectedPlot={plot} viewportPlotId={activeTab === 'updates' ? plot?.id : undefined} plotLink={plotLink}
                  searchPlots={showExplore && query ? mappable ?? null : undefined}
                  cameraKey={showExplore ? query ? `map:${entryKey}` : 'map:browse' : undefined} cameraActive={!showGardenPanel}
                  onCreatePlot={capabilities?.canCreatePlot ? (position) => navigate('/plots/new', { state: { ...createState, mapPosition: position } }) : undefined}
                />
              </Box>
              )}
        </Box>
      </Box>
      {mobile && <Drawer opened={showGardenPanel} onClose={closeDetails} returnFocus={false} position='bottom' size='70%' title='Garden details' closeButtonProps={{ 'aria-label': 'Close garden details' }}>{panel}</Drawer>}
    </Box>
  );
}
