import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, Button, Paper, Stack, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { MapContainer } from 'react-leaflet/MapContainer';
import { TileLayer } from 'react-leaflet/TileLayer';
import { ZoomControl } from 'react-leaflet/ZoomControl';
import { Marker } from 'react-leaflet/Marker';
import { Circle } from 'react-leaflet/Circle';
import { CircleMarker } from 'react-leaflet/CircleMarker';
import { Popup } from 'react-leaflet/Popup';
import { Tooltip } from 'react-leaflet/Tooltip';
import { LocateFixed } from 'lucide-react';
import { useMap, useMapEvents } from 'react-leaflet/hooks';
import { DivIcon, DomEvent, latLng, latLngBounds, Popup as LeafletPopup } from 'leaflet';
import 'leaflet/dist/leaflet.css';

import { bufferedBounds, containsBounds, hasCoordinates, plotsQueryOptions, plotDisplayName, plotStageLabel } from '../plots';
import { isMapPosition, SAN_FRANCISCO_BOUNDS } from '../map-location';
import { currentMapView, isMapView, readExploreView, saveExploreView } from '../map-view';
import GardenIdentity from './GardenIdentity';
import { readExploreSnapshot, saveExploreSnapshot } from '../explore';

const defaultCenter = [37.7749, -122.4194];
const defaultZoom = 13;
const searchMinZoom = 10;
const searchMaxBounds = latLngBounds(SAN_FRANCISCO_BOUNDS).pad(0.5);

function viewportBounds (map) {
  const visible = map.getBounds();
  const bounds = {
    north: Math.min(90, visible.getNorth()),
    south: Math.max(-90, visible.getSouth()),
    east: Math.max(-180, Math.min(180, visible.getEast())),
    west: Math.max(-180, Math.min(180, visible.getWest())),
  };
  if (Object.values(bounds).every(Number.isFinite) && bounds.north >= bounds.south && bounds.east >= bounds.west) return bounds;
}

const gardenIcon = new DivIcon({
  className: 'garden-pin',
  html: '<span class="garden-pin-dot"></span>',
  iconSize: [24, 24],
  iconAnchor: [12, 12],
  popupAnchor: [0, -12],
});

const placementIcon = new DivIcon({
  ...gardenIcon.options,
  iconSize: [44, 44],
  iconAnchor: [22, 22],
});

const PlotMarker = memo(function PlotMarker ({ plot, selected, plotLink, restoreFocus, onOpenPopup, onClosePopup }) {
  const map = useMap();
  const marker = useRef(null);
  const name = plotDisplayName(plot);
  useEffect(() => {
    const element = marker.current?.getElement();
    if (element) {
      element.dataset.exploreResult = plot.id;
      // React Leaflet only applies these labels when the icon is created.
      element.title = name;
      element.dataset.stage = plot.stage ?? '';
      element.dataset.selected = selected ? 'true' : 'false';
      element.setAttribute('aria-label', `${name} · ${plotStageLabel(plot.stage)}`);
      restoreFocus?.(element);
    }
  }, [name, plot.id, plot.stage, selected, restoreFocus]);

  const detailsLink = plotLink?.(plot.id);
  return (
    <Marker
      ref={marker}
      position={[plot.Latitude, plot.Longitude]}
      icon={gardenIcon}
      title={name}
      eventHandlers={{ popupopen: () => onOpenPopup?.(plot), popupclose: () => onClosePopup?.(plot.id) }}
    >
      {selected && (
        <Tooltip permanent direction='bottom' offset={[0, 15]} className='garden-selected-pin-label'>
          {name} · {plotStageLabel(plot.stage)}
        </Tooltip>
      )}
      <Popup className='garden-map-preview' minWidth={Math.max(42, Math.min(240, map.getSize().x - 72))} maxWidth={270}>
        <GardenIdentity plot={plot} preview />
        {detailsLink && (
          <Button
            component={Link} {...detailsLink} onClick={(event) => {
              const camera = detailsLink.replace ? { ...currentMapView(map), size: map.getSize() } : undefined;
              detailsLink.onClick?.(event, { camera });
            }}
            size='sm' fullWidth mt='sm'
          >
            View garden details
          </Button>
        )}
      </Popup>
    </Marker>
  );
});

function withSelectedPin (plots, selectedPlot) {
  if (!selectedPlot) return plots;
  const index = plots.findIndex(({ id }) => id === selectedPlot.id);
  if (!hasCoordinates(selectedPlot)) return index < 0 ? plots : plots.filter((_, i) => i !== index);
  const pins = [...plots];
  pins[index < 0 ? pins.length : index] = selectedPlot;
  return pins;
}

function PlotMarkers ({ selectedPlot, plotLink, focusId, restoreFocus }) {
  const [bounds, setBounds] = useState(null);
  const [markerBounds, setMarkerBounds] = useState(null);
  const [openPlot, setOpenPlot] = useState(null);
  const closePopup = useCallback((id) => setOpenPlot((plot) => plot?.id === id ? null : plot), []);
  const map = useMap();
  // Only the current coverage is retained. Nearby checks keep their own exact queries.
  const { data: plots = [], isPending, isFetching, isError, isStale, refetch } = useQuery({ ...plotsQueryOptions(bounds), gcTime: 0 });

  const refreshViewport = useEffectEvent(() => {
    const next = viewportBounds(map);
    if (!next) return;
    // Rendering follows settled movement independently of cached fetch coverage.
    setMarkerBounds(bufferedBounds(next, 0.1));
    if (containsBounds(bounds, next)) {
      if ((isError || isStale) && !isFetching) refetch();
    } else setBounds(bufferedBounds(next));
  });

  useEffect(() => {
    let timer;
    let dragging = false;
    let zooming = false;
    const cancelUpdate = () => clearTimeout(timer);
    const moving = () => dragging || zooming || map.getPane('mapPane')?.classList.contains('leaflet-pan-anim');
    const scheduleUpdate = () => {
      cancelUpdate();
      // A resize can emit moveend before an inertial pan has settled.
      if (!moving()) timer = setTimeout(() => { if (!moving()) refreshViewport(); }, 250);
    };
    const events = {
      movestart: cancelUpdate,
      dragstart: () => { dragging = true; cancelUpdate(); },
      dragend: () => { dragging = false; },
      zoomstart: () => { zooming = true; cancelUpdate(); },
      zoomend: () => { zooming = false; },
      moveend: scheduleUpdate,
      // An exact-level pinch with zoom animations disabled resets the view without zoomend.
      viewreset: () => { zooming = false; scheduleUpdate(); },
    };
    map.on(events);
    scheduleUpdate();
    return () => { cancelUpdate(); map.off(events); };
  }, [map]);

  const status = isError
    ? 'Unable to load gardens. Please try again by moving the map.'
    : isPending || isFetching
      ? 'Loading gardens…'
      : plots.length === 0 ? 'No gardens in this area.' : '';

  const visiblePlots = useMemo(() => {
    const visible = plots.filter((plot) => plot.id === selectedPlot?.id || plot.id === openPlot?.id || (markerBounds &&
      plot.Latitude <= markerBounds.north && plot.Latitude >= markerBounds.south &&
      plot.Longitude <= markerBounds.east && plot.Longitude >= markerBounds.west));
    if (openPlot && hasCoordinates(openPlot) && !visible.some(({ id }) => id === openPlot.id)) visible.push(openPlot);
    return withSelectedPin(visible, selectedPlot);
  }, [plots, markerBounds, selectedPlot, openPlot]);
  return (
    <>
      {visiblePlots.map((plot) => (
        <PlotMarker key={plot.id} plot={plot} selected={plot.id === selectedPlot?.id} plotLink={plotLink} restoreFocus={plot.id === focusId ? restoreFocus : undefined} onOpenPopup={setOpenPlot} onClosePopup={closePopup} />
      ))}
      <div role='status' aria-live='polite' className='map-status' hidden={!status}>{status}</div>
    </>
  );
}

function searchPadding (map) {
  const container = map.getContainer();
  const layout = container.closest('.garden-map-layout');
  const legend = layout?.querySelector('.garden-map-legend');
  const legendInset = legend ? legend.getBoundingClientRect().right - container.getBoundingClientRect().left : 0;
  const areaButton = layout?.querySelector('.explore-map-area');
  // Leave a pin's 12px hit radius beyond the legend and the right-side controls.
  return {
    paddingTopLeft: [Math.max(24, legendInset + 12), 44],
    paddingBottomRight: [66, areaButton ? 81 : 24],
  };
}

function fitSearchBounds (map, bounds, padding = searchPadding(map)) {
  map.fitBounds(bounds, { maxZoom: 17, ...padding, animate: false });
}

function refitClippedSearch (map, bounds, previousSize) {
  if (!bounds) return;
  const size = map.getSize();
  if (previousSize && size.x >= previousSize.x && size.y >= previousSize.y) return;
  const padding = searchPadding(map);
  const visible = latLngBounds(
    map.containerPointToLatLng(padding.paddingTopLeft),
    map.containerPointToLatLng(size.subtract(padding.paddingBottomRight))
  );
  if (!visible.contains(bounds)) fitSearchBounds(map, bounds, padding);
}

function useMapCameraUpdates () {
  const map = useMap();
  const zooming = useRef(false);
  const frame = useRef(null);
  const pending = useRef(new Map());
  const applying = useRef(false);
  const cancel = useCallback(() => {
    if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    frame.current = null;
    pending.current.clear();
  }, []);
  const flush = useCallback(() => {
    if (zooming.current || frame.current !== null || applying.current) return;
    // A camera write can emit moveend before it returns.
    applying.current = true;
    try {
      for (const [source, update] of pending.current) {
        pending.current.delete(source);
        update();
        if (zooming.current || frame.current !== null) break;
      }
    } finally {
      applying.current = false;
    }
  }, []);
  useEffect(() => {
    const events = {
      zoomstart: () => { zooming.current = true; },
      zoomend: () => { zooming.current = false; },
      moveend: flush,
      viewreset: () => { zooming.current = false; flush(); },
      unload: cancel,
    };
    map.on(events);
    return () => { map.off(events); cancel(); };
  }, [map, flush, cancel]);

  const schedule = useCallback((source, update) => {
    pending.current.delete(source);
    pending.current.set(source, update);
    if (frame.current === null) {
      // Leaflet starts animated zoom on a frame. Let a queued zoom report its start first.
      frame.current = window.requestAnimationFrame(() => { frame.current = null; flush(); });
    }
    return () => {
      if (pending.current.get(source) !== update) return;
      pending.current.delete(source);
      if (pending.current.size === 0) cancel();
    };
  }, [cancel, flush]);
  return { schedule, zooming };
}

function useExploreCamera (cameraKey, searchPlots, { schedule, zooming }) {
  const map = useMap();
  const applied = useRef(null);
  const expandedBounds = useRef(false);
  const locationOverrideKey = useRef(null);
  const resizeFrom = useRef(null);
  const minZoom = searchPlots === undefined ? defaultZoom : searchMinZoom;
  const searchBounds = useMemo(() => searchPlots?.length
    ? latLngBounds(searchPlots.map(({ Latitude, Longitude }) => [Latitude, Longitude]))
    : null, [searchPlots]);
  const expandSearchCoverage = useCallback(() => {
    if (expandedBounds.current) return;
    expandedBounds.current = true;
    map.setMaxBounds(searchMaxBounds);
    map.setMinZoom(searchMinZoom);
  }, [map]);
  const persistCamera = useEffectEvent(() => {
    if (!applied.current || zooming.current || applied.current.key !== cameraKey || searchPlots?.length === 0) return;
    saveExploreSnapshot(cameraKey, { camera: { ...currentMapView(map), size: map.getSize(), extent: applied.current.extent } });
  });
  const applyCamera = useEffectEvent(() => {
    if (!cameraKey || zooming.current || searchPlots === null) return;
    const previousSize = resizeFrom.current;
    resizeFrom.current = null;
    const extent = searchBounds?.toBBoxString() ?? null;
    if (applied.current?.key === cameraKey) {
      const changed = applied.current.extent !== extent;
      if (changed || previousSize) {
        applied.current = { key: cameraKey, extent };
        refitClippedSearch(map, searchBounds, changed ? undefined : previousSize);
        persistCamera();
      }
      return;
    }
    applied.current = { key: cameraKey, extent };
    if (searchPlots) expandSearchCoverage();
    const keepCurrentView = locationOverrideKey.current === cameraKey;
    locationOverrideKey.current = null;
    if (!keepCurrentView) {
      const saved = readExploreSnapshot(cameraKey).camera;
      if (isMapView(saved) && saved.zoom >= minZoom) {
        map.setView(saved.center, saved.zoom, { animate: false });
        const sameExtent = saved.extent === undefined || saved.extent === extent;
        refitClippedSearch(map, searchBounds, sameExtent ? saved.size : undefined);
      } else if (searchBounds) {
        fitSearchBounds(map, searchBounds);
      } else if (!searchPlots) {
        map.setView(defaultCenter, defaultZoom, { animate: false });
      }
    }
    // Raise the minimum after moving so Leaflet does not start a competing zoom.
    if (minZoom > map.getMinZoom()) map.setMinZoom(minZoom);
    if (!searchPlots && expandedBounds.current) {
      expandedBounds.current = false;
      map.setMaxBounds(SAN_FRANCISCO_BOUNDS);
    }
    persistCamera();
  });
  useMapEvents({
    moveend: persistCamera,
    resize: ({ oldSize }) => {
      if (applied.current?.key === cameraKey && searchBounds) {
        resizeFrom.current ??= oldSize;
        schedule('explore', applyCamera);
      }
      if (map.getPane('popupPane')?.childElementCount) {
        // Recalculate the popup after any search fit for the new map size.
        schedule('popup', () => map.eachLayer((layer) => {
          if (layer instanceof LeafletPopup) layer.update();
        }));
      }
    },
  });

  useEffect(() => {
    if (!cameraKey) {
      // Garden details reached from search use the same bounds and zoom limits as the results map.
      if (searchPlots !== undefined) expandSearchCoverage();
      applied.current = null;
      resizeFrom.current = null;
      return;
    }
    if (applied.current === null && searchPlots === undefined && !zooming.current) {
      applyCamera();
      return;
    }
    return schedule('explore', applyCamera);
  }, [cameraKey, searchPlots, schedule, zooming, expandSearchCoverage]);

  return useCallback(() => {
    // An explicit location recenter can arrive before the search has a view to persist.
    if (cameraKey && applied.current?.key !== cameraKey) {
      locationOverrideKey.current = cameraKey;
    }
  }, [cameraKey]);
}

function NearbyGardens ({ position }) {
  const point = latLng(position.latitude, position.longitude);
  const area = point.toBounds(440);
  const bounds = { north: area.getNorth(), south: area.getSouth(), east: area.getEast(), west: area.getWest() };
  const query = useQuery(plotsQueryOptions(bounds));
  const nearby = (query.data ?? []).map((plot) => ({ plot, distance: point.distanceTo([plot.Latitude, plot.Longitude]) }))
    .filter(({ distance }) => distance <= 200).sort((a, b) => a.distance - b.distance);
  return (
    <Text size='sm' role='status'>{query.isError
      ? 'Could not check nearby gardens.'
      : query.isPending || query.isFetching
        ? 'Checking nearby gardens…'
        : nearby.length ? `${nearby.length} garden${nearby.length === 1 ? '' : 's'} within 200 m. Nearest: ${nearby[0].plot['Pocket Garden Name'] || 'Pocket garden'}, ${Math.round(nearby[0].distance)} m away.` : 'No other gardens recorded within 200 m.'}
    </Text>
  );
}

function MapSelection ({ position, onPositionChange, onCreatePlot, selectedPlot, mode, disabled = false, viewportSize, viewportPlotId, exploreControls, onListArea, scheduleCamera, rememberLocation }) {
  const { key: routeKey } = useLocation();
  const focusedPlotId = useRef(null);
  const [message, setMessage] = useState('');
  const [locating, setLocating] = useState(false);
  const [userLocation, setUserLocation] = useState(null);
  const [nearbyPosition] = useDebouncedValue(position, 800);
  const controls = useRef(null);
  const locationRequested = useRef(false);
  const cancelLocationUpdate = useRef(null);
  const map = useMap();
  const cancelLocation = useCallback(() => {
    locationRequested.current = false;
    cancelLocationUpdate.current?.();
    cancelLocationUpdate.current = null;
  }, []);
  const keepCurrentView = useCallback(() => {
    if (!locationRequested.current && !cancelLocationUpdate.current) return;
    cancelLocation();
    setLocating(false);
    setMessage('');
  }, [cancelLocation]);
  // A route change supersedes recentering from the previous screen. The location dot can still update.
  useLayoutEffect(keepCurrentView, [routeKey, keepCurrentView]);
  function placePin ({ lat, lng }) {
    keepCurrentView();
    onPositionChange?.({ latitude: lat, longitude: lng });
  }
  const recenterOnLocation = useEffectEvent((latlng, accuracy) => {
    cancelLocationUpdate.current = null;
    if (!disabled) {
      map.setView(latlng, 17, { animate: false });
      rememberLocation();
      if (mode === 'pick') onPositionChange?.({ latitude: latlng.lat, longitude: latlng.lng, accuracy });
    }
    setLocating(false);
  });
  const persistView = useCallback(() => {
    if (!viewportPlotId || !selectedPlot?.id || focusedPlotId.current !== selectedPlot.id) return;
    saveExploreView({ ...currentMapView(map), plotId: viewportPlotId });
  }, [map, selectedPlot?.id, viewportPlotId]);
  useMapEvents({
    moveend: persistView,
    dblclick: ({ latlng, originalEvent }) => {
      // Markers stop bubbling in Leaflet; also exclude controls and popup content.
      if (originalEvent?.target?.closest?.('.leaflet-marker-icon, .leaflet-control, .leaflet-popup, .garden-map-controls')) return;
      const position = { latitude: latlng.lat, longitude: latlng.lng };
      if (mode === 'explore' && !disabled && isMapPosition(position)) onCreatePlot?.(position);
    },
    click: ({ latlng }) => {
      if (mode === 'pick' && !disabled && latLngBounds(SAN_FRANCISCO_BOUNDS).contains(latlng)) placePin(latlng);
    },
    locationfound: ({ latlng, accuracy }) => {
      const requested = locationRequested.current;
      locationRequested.current = false;
      if (!latLngBounds(SAN_FRANCISCO_BOUNDS).contains(latlng)) {
        cancelLocation();
        setLocating(false);
        setUserLocation(null);
        setMessage('Your location is outside this map. Choose a point on the map instead.');
        return;
      }
      setUserLocation({ center: latlng, accuracy });
      setMessage(`Location found, accurate to about ${Math.round(accuracy)} metres.`);
      // Only a button request should recenter the map or place the garden pin.
      if (requested && !disabled) {
        cancelLocationUpdate.current = scheduleCamera('location', () => recenterOnLocation(latlng, accuracy));
      } else if (!cancelLocationUpdate.current) setLocating(false);
    },
    locationerror: () => {
      cancelLocation();
      map.stopLocate();
      setLocating(false);
      setUserLocation(null);
      setMessage('Could not use your location. Check location access or choose a point on the map.');
    },
  });
  useEffect(() => {
    // Reserve double-click for creation only when that shortcut is available.
    if (mode === 'explore' && onCreatePlot && !disabled) map.doubleClickZoom.disable();
    else map.doubleClickZoom.enable();
  }, [map, mode, onCreatePlot, disabled]);
  useEffect(() => {
    if (controls.current) { DomEvent.disableClickPropagation(controls.current); DomEvent.disableScrollPropagation(controls.current); }
  }, []);
  useEffect(() => {
    if (position && isMapPosition(position)) {
      map.setView([position.latitude, position.longitude], 17);
      return;
    }
    if (selectedPlot?.id && selectedPlot.id !== focusedPlotId.current) map.closePopup();
    const latitude = selectedPlot?.Latitude;
    const longitude = selectedPlot?.Longitude;
    if (!isMapPosition({ latitude, longitude })) {
      focusedPlotId.current = null;
      return;
    }
    if (selectedPlot.id === focusedPlotId.current) return;
    const entryCamera = readExploreSnapshot(routeKey).detailCamera;
    const saved = !focusedPlotId.current && (
      entryCamera?.plotId === selectedPlot.id && isMapView(entryCamera) ? entryCamera : readExploreView(viewportPlotId)
    );
    return scheduleCamera('garden', () => {
      focusedPlotId.current = selectedPlot.id;
      map.setView(saved?.center ?? [latitude, longitude], saved?.zoom ?? 17, { animate: false });
    });
  }, [map, position?.latitude, position?.longitude, selectedPlot?.id, selectedPlot?.Latitude, selectedPlot?.Longitude, viewportPlotId, routeKey, scheduleCamera]);
  useEffect(persistView, [persistView]);
  useLayoutEffect(() => {
    // A route can reveal the mobile map before ResizeObserver reports its new dimensions.
    map.invalidateSize();
  }, [map, routeKey, viewportSize?.width, viewportSize?.height]);
  useEffect(() => () => { cancelLocation(); map.stopLocate(); }, [cancelLocation, map]);
  function locate () {
    locationRequested.current = true;
    setLocating(true);
    setMessage('Finding your location…');
    map.stopLocate();
    map.locate({ watch: true, enableHighAccuracy: true, timeout: 10000 });
  }
  const locationStatus = message && <Text size='sm' role='status'>{message}</Text>;
  return (
    <>
      {mode === 'pick' && (
        <Paper ref={controls} className='garden-map-controls' p='xs' shadow='sm'>
          <Stack gap='xs'>
            <Button size='sm' disabled={disabled} loading={locating} variant='default' onClick={locate}>Use my location</Button>
            <Button size='compact-md' disabled={disabled} variant='default' onClick={() => placePin(map.getCenter())}>Place pin at map center</Button>
            <Text size='sm'>Tap the map to place a pin. Drag the pin to adjust it.</Text>
            {locationStatus}
            {position && (position.latitude === nearbyPosition?.latitude && position.longitude === nearbyPosition?.longitude
              ? <NearbyGardens position={nearbyPosition} />
              : <Text size='sm' role='status'>Checking nearby gardens…</Text>)}
          </Stack>
        </Paper>
      )}
      {exploreControls && createPortal(
        <>
          <ActionIcon
            size={44} className='explore-map-locate' aria-label='Use my location' title='Use my location'
            disabled={disabled} loading={locating} variant='default' onClick={locate}
          ><LocateFixed size={20} aria-hidden='true' />
          </ActionIcon>
          <div className='explore-map-actions'>
            {locationStatus && <div className='explore-location-status'>{locationStatus}</div>}
            {onListArea && (
              <Button
                size='sm' className='explore-map-area' variant='default' disabled={locating} onClick={() => {
                  map.invalidateSize({ animate: false });
                  const bounds = viewportBounds(map);
                  if (bounds) onListArea(bounds);
                }}
              >
                List this map area
              </Button>
            )}
          </div>
        </>, exploreControls
      )}
      {userLocation && (
        <>
          <Circle center={userLocation.center} radius={userLocation.accuracy} interactive={false} pathOptions={{ color: '#4285f4', weight: 1, opacity: 0.3, fillOpacity: 0.12 }} />
          <CircleMarker center={userLocation.center} radius={8} interactive={false} pathOptions={{ color: '#fff', weight: 3, fillColor: '#4285f4', fillOpacity: 1 }} />
        </>
      )}
      {position && <Marker
        position={[position.latitude, position.longitude]} icon={placementIcon} draggable={!disabled} title='New garden location' eventHandlers={{
          dragend: ({ target }) => {
            if (disabled) { target.setLatLng([position.latitude, position.longitude]); return; }
            const point = target.getLatLng();
            if (latLngBounds(SAN_FRANCISCO_BOUNDS).contains(point)) placePin(point);
            else { target.setLatLng([position.latitude, position.longitude]); setMessage('Keep the pin within this map’s coverage.'); }
          }
        }}
                   />}
    </>
  );
}

function cancelZoomOnUnload ({ target: map }) {
  map.once('unload', () => {
    // Prevent Leaflet 1.9.4's delayed zoom callbacks from accessing a removed map pane (Leaflet #9575).
    clearTimeout(map.scrollWheelZoom?._timer);
    map._animatingZoom = false;
  });
}

function MapContents ({ cameraKey, searchPlots, selectedPlot, plotLink, focusId, restoreFocus, ...selection }) {
  const camera = useMapCameraUpdates();
  const rememberLocation = useExploreCamera(cameraKey, searchPlots, camera);
  return (
    <>
      {searchPlots === undefined
        ? <PlotMarkers selectedPlot={selectedPlot} plotLink={plotLink} focusId={focusId} restoreFocus={restoreFocus} />
        : withSelectedPin(searchPlots ?? [], selectedPlot).map((plot) => <PlotMarker key={plot.id} plot={plot} selected={plot.id === selectedPlot?.id} plotLink={plotLink} restoreFocus={plot.id === focusId ? restoreFocus : undefined} />)}
      <MapSelection {...selection} selectedPlot={selectedPlot} scheduleCamera={camera.schedule} rememberLocation={rememberLocation} />
    </>
  );
}

const vectorStartupTimeout = 4000;
let vectorUnavailable = false;

function canStartVectorBasemap () {
  if (vectorUnavailable || !window.WebGL2RenderingContext) return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return true;
    }
  } catch { /* A browser can expose the interface without allocating a context. */ }
  vectorUnavailable = true;
  return false;
}

function GardenBasemap () {
  const map = useMap();
  const [showRaster, setShowRaster] = useState(false);

  useEffect(() => {
    const container = map.getContainer();
    const isVisible = () => container.clientWidth > 0 && container.clientHeight > 0;
    let disposed = false;
    let timeout;
    let unmount;

    function dispose () {
      disposed = true;
      clearTimeout(timeout);
      map.off('resize', loadWhenVisible);
      unmount?.();
    }

    function useFallback (contextLost = false) {
      if (disposed) return;
      if (contextLost) vectorUnavailable = true;
      dispose();
      setShowRaster(true);
    }

    async function loadWhenVisible () {
      if (disposed || timeout !== undefined || !isVisible()) return;
      if (!canStartVectorBasemap()) { useFallback(); return; }
      timeout = setTimeout(useFallback, vectorStartupTimeout);
      try {
        const { mountGardenVectorBasemap } = await import('./GardenVectorBasemap');
        if (disposed) return;
        if (!isVisible()) {
          clearTimeout(timeout);
          timeout = undefined;
          return;
        }
        map.off('resize', loadWhenVisible);
        unmount = mountGardenVectorBasemap(map, () => clearTimeout(timeout), useFallback);
        if (!unmount) useFallback(true);
      } catch { useFallback(); }
    }

    if (!window.WebGL2RenderingContext || vectorUnavailable) { useFallback(); return; }
    map.on('resize', loadWhenVisible);
    loadWhenVisible();
    return dispose;
  }, [map]);

  return showRaster && (
    <TileLayer
      className='garden-basemap-fallback'
      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      url='https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
    />
  );
}

function LeafletContainer ({ mode = 'explore', mapRef, ...props }) {
  return (
    <MapContainer
      ref={mapRef}
      center={defaultCenter}
      zoom={defaultZoom}
      zoomAnimation={mode !== 'pick'}
      whenReady={cancelZoomOnUnload}
      minZoom={defaultZoom}
      maxZoom={18}
      maxBounds={SAN_FRANCISCO_BOUNDS}
      maxBoundsViscosity={1}
      scrollWheelZoom
      zoomControl={false}
      style={{ height: '100%', width: '100%' }}
    >
      <GardenBasemap />
      <ZoomControl position={mode === 'pick' ? 'topleft' : 'topright'} />
      <MapContents mode={mode} {...props} />
    </MapContainer>
  );
}

export default LeafletContainer;
