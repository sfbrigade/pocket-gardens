import { useAuthContext } from 'src/AuthContext';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Group, Tabs, VisuallyHidden, useMantineTheme } from '@mantine/core';
import { useMediaQuery, useMounted } from '@mantine/hooks';
import { useHead } from '@unhead/react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import header from './Plots/PlotHeader.module.css';
import classes from './Home.module.css';

import { useExploreLocation } from 'src/ExploreLocation';
import { ExploreCreateLink, ExploreGardenList, ExploreResultStatus, ExploreToolbar } from './Components/ExploreResults';
import GardenMap from './Components/GardenMap';
import PlotDetails, { PlotPlants } from './Plots/PlotDetails';
import PlotHeader, { PlotHeaderActions, PlotToolbarButton } from './Plots/PlotHeader';
import GardenPhotoGallery from 'src/Plots/GardenPhotoGallery';
import { buildGardenPhotos, visitPhotos } from 'src/Plots/garden-photos';
import PlotLoadStatus from './Plots/PlotLoadStatus';
import { usePlotEditAccess } from './Plots/plot-edit-access';
import MaintenanceHistory, { MaintenanceActions } from './Maintenance/MaintenanceHistory';
import { maintenanceHistoryOptions, useMaintenanceCapabilities } from 'src/Maintenance/maintenance-queries';
import { exploreQueryOptions, gardenDetailTab, isReservedPlotId, plotPhotosOptions, plotQueryOptions, plotCapabilitiesOptions, publicPlotPath } from './plots';
import { exploreBackLink, exploreLinkOptions, exploreOrigin, exploreParams, explorePath, plainLinkClick, readExploreSnapshot, readGardenReturn, saveExploreSnapshot } from './explore';
import { isMapPosition } from './map-location';
import { currentMapView } from './map-view';

export default function Home ({ unavailableLink = false }) {
  useHead({ title: 'Pocket Gardens' });
  const mounted = useMounted();
  const { user, isPending } = useAuthContext();
  const theme = useMantineTheme();
  const desktop = useMediaQuery(`(min-width: ${theme.breakpoints.md})`, false);
  const { plotId } = useParams();
  const invalidLink = unavailableLink || isReservedPlotId(plotId);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const activeTab = gardenDetailTab(searchParams.get('tab'));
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
  const listRef = useRef(null);
  const detailsRef = useRef(null);
  const mapRef = useRef(null);
  const { focusId, source = view } = useMemo(
    () => !mounted || showGardenPanel ? {} : readExploreSnapshot(entryKey),
    [mounted, showGardenPanel, entryKey]
  );
  const showList = showExplore && (view === 'list' || (desktop && !showGardenPanel));
  const showMap = (!showGardenPanel || desktop) && (!showExplore || view === 'map');
  const showResults = showExplore && (showList || (showMap && filtered));
  const { origin: sortOrigin } = useExploreLocation();
  const results = useQuery({ ...exploreQueryOptions(currentExplore, sortOrigin, user?.id), enabled: mounted && !isPending && showResults });
  const resultPlots = isPending ? undefined : results.data?.plots;
  const mappable = useMemo(() => resultPlots?.filter((garden) => isMapPosition({ latitude: garden.Latitude, longitude: garden.Longitude })), [resultPlots]);

  const plotLink = useCallback((id) => {
    const to = publicPlotPath(id);
    if (!exploreReturn) return { to };
    return {
      to,
      replace: showGardenPanel,
      state: { exploreReturn },
      onClick: (event, { scrollTop, camera, source = 'map' } = {}) => {
        if (!plainLinkClick(event)) return;
        const snapshot = { focusId: id, source };
        if (scrollTop !== undefined) snapshot.scrollTop = scrollTop;
        saveExploreSnapshot(exploreReturn.key, snapshot);
        if (camera) {
          saveExploreSnapshot(mapSnapshotKey, { camera: { ...readExploreSnapshot(mapSnapshotKey).camera, ...camera } });
        }
      },
    };
  }, [showGardenPanel, exploreReturn, mapSnapshotKey]);

  const restoreFocus = useCallback((element) => {
    if (element && (document.activeElement === document.body || document.activeElement === resultsRef.current)) {
      element.focus({ preventScroll: true });
    }
  }, []);

  useLayoutEffect(() => {
    if (focusId && document.activeElement === document.body) resultsRef.current?.focus({ preventScroll: true });
  }, [entryKey, focusId]);

  useLayoutEffect(() => {
    const panel = detailsRef.current;
    if (mounted && showGardenPanel && panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  }, [mounted, showGardenPanel, location.pathname]);

  const latestExplore = useRef(null);
  useLayoutEffect(() => {
    latestExplore.current = { showGardenPanel, currentExplore, entryKey, location };
  });
  useLayoutEffect(() => () => { latestExplore.current = null; }, []);

  function changeExplore (patch, replace = false) {
    const path = explorePath({ ...currentExplore, ...patch });
    if (path === `${location.pathname}${location.search}`) return;
    navigate(path, replace ? { replace, state: { exploreEntry: entryKey } } : undefined);
  }

  function resetExploreSort () {
    const latest = latestExplore.current;
    if (!latest || latest.showGardenPanel) return;
    const { currentExplore: explore, entryKey: key, location: current } = latest;
    listRef.current?.resetScroll();
    saveExploreSnapshot(key, { scrollTop: 0, focusId: undefined });
    if (explore.page > 1) {
      const path = explorePath({ ...explore, page: 1 });
      if (path !== `${current.pathname}${current.search}`) {
        navigate(path, { replace: true, state: { exploreEntry: key } });
      }
    }
  }

  function selectArea (area) {
    resultsRef.current?.focus({ preventScroll: true });
    changeExplore({ area, page: 1, view: area ? 'list' : view });
  }

  const createOptions = showGardenPanel ? exploreLinkOptions(origin) : { state: { exploreReturn } };
  function selectTab (value) {
    const tab = gardenDetailTab(value);
    const search = new URLSearchParams(searchParams);
    if (tab === 'info') search.delete('tab');
    else search.set('tab', tab);
    navigate({ pathname: location.pathname, search: search.toString(), hash: location.hash }, { replace: true, state: location.state });
  }
  const { data: capabilities } = useQuery({ ...plotCapabilitiesOptions(), enabled: mounted });
  const plotQuery = useQuery({
    ...plotQueryOptions(plotId, user?.id),
    enabled: mounted && !isPending && !!plotId && !invalidLink,
    retry: 1,
  });
  const unavailable = invalidLink || plotQuery.data === null;
  const plot = isPending || unavailable ? undefined : plotQuery.data;
  const gardenId = plot?.id;
  const editAccess = usePlotEditAccess(plot);
  const { account, viewerKey, capabilities: maintenanceCapabilities, authPending } = useMaintenanceCapabilities(mounted && (!!plot || showMap));
  const viewerReady = mounted && !!gardenId && !authPending;
  const photoQuery = useQuery({ ...plotPhotosOptions(gardenId, viewerKey), enabled: viewerReady });
  const history = useInfiniteQuery({ ...maintenanceHistoryOptions(gardenId, viewerKey), enabled: viewerReady && activeTab === 'updates' });
  const visits = authPending ? undefined : photoQuery.data?.visits;
  const photos = useMemo(() => plot ? buildGardenPhotos(plot, visits, history.data) : [], [plot, visits, history.data]);
  const [selection, setSelection] = useState(null);
  const photoIndex = selection ? photos.findIndex(photo => photo.key === selection.key) : -1;
  const fallback = viewerReady && selection?.fromHistory && (photoQuery.fetchStatus !== 'idle' || photoQuery.isError)
    ? history.data?.flatMap(visitPhotos).find(photo => photo.key === selection.key)
    : null;
  if (selection && (selection.gardenId !== gardenId || (photoIndex < 0 && !fallback))) {
    setSelection(null);
  } else if (selection?.fromHistory && photoIndex >= 0) {
    // Once the gallery catches up, removing this photo must also dismiss the viewer.
    setSelection({ gardenId, key: selection.key });
  }

  function handleSelectPhoto (photo) {
    setSelection({ gardenId, key: photo.key });
  }

  function handleHistoryPhoto (photo) {
    if (photos.some(item => item.key === photo.key)) return handleSelectPhoto(photo);
    // A newer History thumbnail should still open if the gallery refresh fails offline.
    setSelection({ gardenId, key: photo.key, fromHistory: true });
    photoQuery.refetch({ cancelRefetch: false });
  }

  const maintenanceAccess = authPending ? undefined : maintenanceCapabilities.data;
  function plotActionLink (id, action) {
    return {
      to: `${publicPlotPath(id)}/${action}`,
      ...createOptions,
      onClick: plotLink(id).onClick,
    };
  }
  const backLink = exploreBackLink(navigate, origin);
  const createProps = capabilities?.canCreatePlot ? { to: '/plots/new', ...createOptions } : undefined;

  const returnKey = navigationState?.gardenReturnKey;
  const returnAction = useMemo(
    () => mounted && gardenId ? readGardenReturn(gardenId, location.key, returnKey)?.action : undefined,
    [mounted, gardenId, location.key, returnKey]
  );
  const restoreDetailFocus = useCallback((element) => {
    if (returnAction && element?.dataset.gardenAction === returnAction &&
      (document.activeElement === document.body || document.activeElement === detailsRef.current)) {
      element.focus();
    }
  }, [returnAction]);

  function rememberDetailReturn (event) {
    if (!plainLinkClick(event)) return;
    const gardenReturn = { plotId: gardenId, action: event.currentTarget.dataset.gardenAction };
    const map = mapRef.current;
    if (map) {
      gardenReturn.cameraKey = `detail:${location.key}`;
      saveExploreSnapshot(gardenReturn.cameraKey, { camera: currentMapView(map) });
    }
    saveExploreSnapshot(location.key, { gardenReturn });
  }
  const actionLink = {
    state: { ...exploreLinkOptions(origin).state, gardenReturnKey: location.key },
    onClick: rememberDetailReturn,
    ref: restoreDetailFocus,
  };

  return (
    <Box
      className={classes.page}
      data-explore-page
      data-detail={showGardenPanel || undefined}
      data-view={view}
    >
      {!showGardenPanel && <VisuallyHidden component='h1'>Explore gardens</VisuallyHidden>}
      {showGardenPanel && (
        <Box component='aside' ref={detailsRef} tabIndex={-1} className={classes.details} aria-label='Garden details'>
          <Group className={header.detailToolbar} gap='xs' justify='space-between'>
            <PlotToolbarButton component={Link} {...backLink} aria-label={origin ? 'Back to results' : 'Back to map'}>
              <ChevronLeft size={20} aria-hidden='true' /><span>Back</span>
            </PlotToolbarButton>
            {plot && <PlotHeaderActions key={plot.id} plot={plot} canEdit={editAccess.canEdit} activeTab={activeTab} actionLink={actionLink} />}
          </Group>
          <div className={classes.detailScroll} key={plotId}>
            {!plot && <VisuallyHidden component='h1'>Garden details</VisuallyHidden>}
            {(navigationState?.created || navigationState?.edited || navigationState?.plantsEdited || !plot || plotQuery.isError) && (
              <div className={classes.detailMessage}>
                {navigationState?.created && <Alert color='leaf' role='status'>Garden created. It is saved and on the map.</Alert>}
                {navigationState?.edited && <Alert color='leaf' role='status'>Garden details saved.</Alert>}
                {navigationState?.plantsEdited && <Alert color='leaf' role='status'>Plant inventory saved.</Alert>}
                <PlotLoadStatus query={plotQuery} unavailable={unavailable} />
              </div>
            )}
            {plot && (
              <>
                <PlotHeader plot={plot} photoCount={photos.length} onOpenPhotos={() => handleSelectPhoto(photos[0])} />
                {photoQuery.isError && !authPending && (
                  <Alert color='red' role='alert' mx={20} mt='xs'>
                    Unable to load visit photos.
                    <Button variant='subtle' loading={photoQuery.isFetching} onClick={() => photoQuery.refetch()}>Retry visit photos</Button>
                  </Alert>
                )}
                <Tabs keepMounted={false} value={activeTab} onChange={selectTab} className={classes.detailTabs}>
                  <Tabs.List grow aria-label='Garden details'>
                    <Tabs.Tab value='info'>Info</Tabs.Tab>
                    <Tabs.Tab value='plants'>Plants</Tabs.Tab>
                    <Tabs.Tab value='updates'>History</Tabs.Tab>
                  </Tabs.List>
                  <Tabs.Panel value='info'><PlotDetails plot={plot} editAccess={editAccess} formLink={actionLink} /></Tabs.Panel>
                  <Tabs.Panel value='plants'><PlotPlants plot={plot} editAccess={editAccess} formLink={actionLink} /></Tabs.Panel>
                  <Tabs.Panel value='updates'>
                    {!authPending && <MaintenanceHistory plot={plot} query={history} onOpenPhoto={handleHistoryPhoto} viewerKey={viewerKey} capabilities={maintenanceAccess} formLink={actionLink} />}
                  </Tabs.Panel>
                </Tabs>
                <GardenPhotoGallery
                  photos={fallback ? [fallback] : photos}
                  index={fallback ? 0 : photoIndex}
                  onSelect={handleSelectPhoto}
                  onClose={() => setSelection(null)}
                  desktop={desktop}
                />
              </>
            )}
          </div>
          {plot && <MaintenanceActions plot={plot} account={account} capabilities={maintenanceAccess} formLink={actionLink} />}
        </Box>
      )}
      <Box ref={resultsRef} className={classes.content} tabIndex={-1} role='region' aria-label='Explore gardens'>
        {(!showGardenPanel || showList) && (
          <Box className={classes.browse}>
            {!showGardenPanel && (
              <ExploreToolbar
                query={query} view={view}
                onSearch={(value) => changeExplore({ query: value, area: undefined, page: 1 })}
                onView={(nextView) => { if (nextView !== view) changeExplore({ view: nextView }, true); }}
                onClearArea={area ? () => selectArea(undefined) : undefined}
                onLocationChange={resetExploreSort}
              />
            )}
            {!showGardenPanel && createProps && <ExploreCreateLink {...createProps} />}
            {showResults && (
              <ExploreResultStatus
                nearest={!!sortOrigin} search={query} area={area} page={page} results={results} unmapped={view === 'map' && resultPlots ? resultPlots.length - mappable.length : 0}
                onPage={showGardenPanel ? undefined : (value) => changeExplore({ page: value })}
              />
            )}
            {showList && (
              <ExploreGardenList ref={listRef} plots={resultPlots} entryKey={entryKey} active={!showGardenPanel} plotLink={plotLink} focusId={source === 'map' ? undefined : focusId} restoreFocus={restoreFocus} />
            )}
          </Box>
        )}
        {showMap && (
          <Box className={classes.mapFrame}>
            {showGardenPanel && showResults && !showList && (
              <div className={classes.mapResultStatus}>
                <ExploreResultStatus nearest={!!sortOrigin} search={query} area={area} page={page} results={results} unmapped={resultPlots ? resultPlots.length - mappable.length : 0} />
              </div>
            )}
            <GardenMap
              key={account} ref={mapRef}
              account={account}
              plotUpdateLink={maintenanceAccess?.canCreate ? id => plotActionLink(id, 'updates/new') : undefined}
              plotReportLink={account === 'anonymous' && maintenanceAccess?.canCreate === false ? id => plotActionLink(id, 'report') : undefined}
              selectedPlot={plot} plotLink={plotLink} focusId={source === 'list' && showList ? undefined : focusId} restoreFocus={restoreFocus}
              searchPlots={showExplore && filtered ? mappable ?? null : undefined}
              cameraKey={showGardenPanel ? undefined : mapSnapshotKey}
              onListArea={!showGardenPanel && !query ? selectArea : undefined}
              onLocationChange={resetExploreSort}
              onCreatePlot={capabilities?.canCreatePlot ? (position) => navigate('/plots/new', { ...createOptions, state: { ...createOptions.state, mapPosition: position } }) : undefined}
            />
          </Box>
        )}
      </Box>
    </Box>
  );
}
