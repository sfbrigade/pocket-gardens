import { useAuthContext } from 'src/AuthContext';
import { memo, useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, NativeSelect } from '@mantine/core';
import { useDebouncedCallback } from '@mantine/hooks';
import { useIsMutating, useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { Map as MapLibreMap, Marker, NavigationControl, Popup, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import classes from './GardenMap.module.css';

import { bufferedBounds, containsBounds, hasCoordinates, plotsQueryOptions, plotDisplayName, plotStageLabel } from '../plots';
import { isMapPosition } from '../map-location';
import { currentMapView, isMapView } from '../map-view';
import { readExploreSnapshot, readGardenReturn } from '../explore';
import { draftKey, readMaintenanceDraft } from 'src/Maintenance/maintenance-draft';
import { OBSERVATION_ELIGIBLE_STAGES, readVisitorReportDraft, visitorReportDraftKey } from 'src/VisitorReports/visitor-report-draft';
import GardenIdentity from './GardenIdentity';
import MapSelection from './MapSelection';
import useExploreCamera, { cityBounds, defaultCamera, detailZoom, mapSize, maxZoom, viewportBounds } from './useExploreCamera';

// Vite emits the worker separately from the hashed MapLibre chunk.
setWorkerUrl(workerUrl);
const positron = 'https://tiles.openfreemap.org/styles/positron';
const updateLabels = {
  active: 'Add an update',
  preparing: 'Add an update',
  paused: 'Record an observation',
};
const previewPadding = { top: 8, right: 8, bottom: 40, left: 8 };

const PlotMarker = memo(function PlotMarker ({ map, plot, selected, restoreFocus, onOpen }) {
  const [marker] = useState(() => new Marker({ element: document.createElement('div'), className: classes.marker }));
  const button = useRef(null);
  const name = plotDisplayName(plot);
  const unconfirmed = plot.locationConfirmed === false;
  const label = `${name} · ${plotStageLabel(plot.stage)}`;

  useLayoutEffect(() => {
    marker.setLngLat([plot.Longitude, plot.Latitude]);
  }, [marker, plot.Longitude, plot.Latitude]);
  useLayoutEffect(() => {
    marker.addTo(map);
    return () => { marker.remove(); };
  }, [map, marker]);
  useLayoutEffect(() => {
    restoreFocus?.(button.current);
  }, [restoreFocus]);

  return createPortal(
    <button
      ref={button} type='button' className={classes.pin}
      data-explore-result={plot.id} data-stage={plot.stage} data-selected={selected}
      data-location-confirmed={plot.locationConfirmed}
      title={name} aria-label={unconfirmed ? `${label} · Location unconfirmed` : label}
      onClick={(event) => onOpen(plot, event.currentTarget)}
    >
      <span className={classes.pinDot} />
      {selected && <span className={classes.selectedPinLabel}>{label}</span>}
    </button>,
    marker.getElement()
  );
});

function GardenPreview ({ map, plot, pins, plotLink, plotUpdateLink, plotReportLink, account, trigger, onSelect, onClose }) {
  const [content] = useState(() => document.createElement('div'));
  const popupElement = useRef(null);
  const detailsLink = plotLink?.(plot.id);
  const storageKey = draftKey(account, plot.id);
  const reportKey = visitorReportDraftKey(account, plot.id, null);
  const saving = useIsMutating({ mutationKey: ['maintenance-save', storageKey], exact: true }) > 0;
  const reportSaving = useIsMutating({ mutationKey: ['visitor-report-save', reportKey], exact: true }) > 0;
  const hasDraft = plotUpdateLink && readMaintenanceDraft(storageKey);
  const action = plot.stage === 'archived' ? null : hasDraft ? 'Resume update draft' : updateLabels[plot.stage];
  const updateLink = action && plotUpdateLink?.(plot.id);
  const canReport = !updateLink && plotReportLink && OBSERVATION_ELIGIBLE_STAGES.includes(plot.stage);
  const reportAction = canReport ? (readVisitorReportDraft(reportKey) ? 'Resume observation draft' : 'Report an observation') : null;
  const secondaryLink = updateLink || (canReport && plotReportLink(plot.id));
  const secondaryAction = updateLink ? action : reportAction;
  const secondaryBusy = updateLink ? saving : reportSaving;
  const ready = ['confirmed', 'not_required'].includes(plot.permissionStatus);
  const notice = {
    potential: ready
      ? 'Next: review site suitability and preparation plans.'
      : 'Site being considered. Suitability and permission need confirmation.',
    preparing: ready
      ? 'Next: finish site preparation and confirm planting plans.'
      : 'Next: confirm permission before planting.',
    paused: 'Garden work is on hold. Observations can still be recorded.',
    archived: 'Archived garden. View recorded information and history.',
  }[plot.stage];
  // Zooming cannot separate gardens that have exactly the same coordinates.
  const colocated = pins.filter((pin) => pin.Longitude === plot.Longitude && pin.Latitude === plot.Latitude);
  // Padding guides anchor choice, but on small screens no anchor may fit.
  const keepVisible = useEffectEvent(() => {
    const element = popupElement.current;
    if (!element) return;
    const box = element.getBoundingClientRect();
    const frame = map.getContainer().getBoundingClientRect();
    const { top, right, bottom, left } = previewPadding;
    const dx = Math.min(0, box.left - frame.left - left) || Math.max(0, box.right - frame.right + right);
    const dy = Math.min(0, box.top - frame.top - top) || Math.max(0, box.bottom - frame.bottom + bottom);
    if (box.width && (dx || dy)) map.panBy([dx, dy], { duration: 0 });
  });
  useLayoutEffect(() => {
    const popup = new Popup({
      offset: 14, padding: previewPadding, maxWidth: 'none', closeOnClick: false, focusAfterOpen: false,
    }).setLngLat([plot.Longitude, plot.Latitude]).setDOMContent(content).addTo(map);
    const element = popup.getElement();
    popupElement.current = element;
    popup.on('close', onClose);
    function onMapClick ({ originalEvent }) {
      if (!originalEvent?.target?.closest?.('.maplibregl-marker, .maplibregl-popup')) onClose();
    }
    function onKeyDown (event) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      popup.remove();
      trigger.focus({ preventScroll: true });
    }
    element.addEventListener('keydown', onKeyDown);
    // Default focus scrolls the map container before the preview is positioned.
    element.querySelector('select, a, button')?.focus({ preventScroll: true });
    map.on('click', onMapClick);
    map.on('resize', keepVisible);
    return () => {
      popupElement.current = null;
      map.off('click', onMapClick);
      map.off('resize', keepVisible);
      element.removeEventListener('keydown', onKeyDown);
      popup.off('close', onClose);
      popup.remove();
    };
  }, [map, content, trigger, plot.Latitude, plot.Longitude, onClose]);
  useLayoutEffect(() => {
    keepVisible();
  }, [plot.id, trigger, plot.Latitude, plot.Longitude, plot.locationConfirmed, notice, secondaryLink?.to, secondaryAction]);

  return createPortal(
    <div className={classes.previewContent}>
      <div className={classes.previewBody}>
        {colocated.length > 1 && (
          <NativeSelect
            label={`${colocated.length} gardens at this location`} mb='xs' value={plot.id}
            onChange={(event) => {
              const selected = colocated.find((pin) => pin.id === event.currentTarget.value);
              if (selected) onSelect(selected);
            }}
          >
            {colocated.map((pin) => {
              const name = plotDisplayName(pin);
              const label = pin.displayId && !name.endsWith(` · ${pin.displayId}`) ? `${name} · ${pin.displayId}` : name;
              return <option key={pin.id} value={pin.id}>{label}</option>;
            })}
          </NativeSelect>
        )}
        <GardenIdentity plot={plot} preview notice={notice} />
      </div>
      {detailsLink && (
        <Button
          component={Link} {...detailsLink} onClick={(event) => {
            const camera = detailsLink.replace ? { ...currentMapView(map), size: mapSize(map) } : undefined;
            detailsLink.onClick?.(event, { camera });
          }}
          size='sm' fullWidth mt='sm'
        >
          View garden details
        </Button>
      )}
      {secondaryLink && (
        <Button
          component={Link} {...secondaryLink} aria-busy={secondaryBusy || undefined} variant='default' size='sm' fullWidth mt='xs'
          onClick={event => secondaryLink.onClick?.(event, { camera: { ...currentMapView(map), size: mapSize(map) } })}
        >
          {secondaryAction}
        </Button>
      )}
    </div>, content
  );
}

function withSelectedPin (plots, selectedPlot) {
  if (!selectedPlot) return plots;
  const index = plots.findIndex(({ id }) => id === selectedPlot.id);
  if (!hasCoordinates(selectedPlot)) return index < 0 ? plots : plots.filter((_, i) => i !== index);
  const pins = [...plots];
  pins[index < 0 ? pins.length : index] = selectedPlot;
  return pins;
}

function insideBounds (plot, bounds) {
  return bounds && plot.Latitude <= bounds.north && plot.Latitude >= bounds.south &&
    plot.Longitude <= bounds.east && plot.Longitude >= bounds.west;
}

function useViewportPlots (map, enabled, openPlot, account) {
  const [bounds, setBounds] = useState(null);
  const [markerBounds, setMarkerBounds] = useState(null);
  const { data: plots = [], isPending, isFetching, isError, isStale, refetch } = useQuery({
    ...plotsQueryOptions(enabled ? bounds : null, account), gcTime: 0,
  });
  const refreshViewport = useEffectEvent(() => {
    if (map.isMoving()) return;
    const next = viewportBounds(map);
    if (!next) return;
    // Cull offscreen DOM markers sooner than we discard the fetched coverage.
    setMarkerBounds(bufferedBounds(next, 0.1));
    if (containsBounds(bounds, next)) {
      if ((isError || isStale) && !isFetching) refetch();
    } else setBounds(bufferedBounds(next));
  });
  const debounceRefresh = useDebouncedCallback(() => refreshViewport(), 250);
  useEffect(() => {
    if (!enabled) {
      setBounds(null);
      setMarkerBounds(null);
      return;
    }
    const cancel = () => debounceRefresh.cancel();
    map.on('movestart', cancel);
    map.on('moveend', debounceRefresh);
    debounceRefresh();
    return () => {
      cancel();
      map.off('movestart', cancel);
      map.off('moveend', debounceRefresh);
    };
  }, [map, enabled, debounceRefresh]);

  const status = isError
    ? 'Unable to load gardens. Please try again by moving the map.'
    : isPending || isFetching
      ? 'Loading gardens…'
      : plots.length === 0 ? 'No gardens in this area.' : '';

  const visible = useMemo(() => {
    const pins = plots.filter(plot => plot.id === openPlot?.id || insideBounds(plot, markerBounds));
    // Keep the popup across pans, but respect a refresh that omitted a garden inside its coverage.
    if (openPlot && !insideBounds(openPlot, bounds) && !pins.some(({ id }) => id === openPlot.id)) pins.push(openPlot);
    return pins;
  }, [plots, bounds, markerBounds, openPlot]);
  return { visible, status };
}

function MapContents ({ map, basemapReady, cameraKey, searchPlots, selectedPlot, plotLink, plotUpdateLink, plotReportLink, account, focusId, restoreFocus, ...selection }) {
  const { key, state } = useLocation();
  const [popup, setPopup] = useState(null);
  const close = useCallback(() => setPopup(null), []);
  const toggle = useCallback((plot, trigger) => {
    setPopup((previous) => previous?.plot.id === plot.id ? null : { plot, trigger });
  }, []);
  const select = useCallback((plot) => {
    setPopup((previous) => previous && { ...previous, plot });
  }, []);
  const rememberLocation = useExploreCamera(map, cameraKey, searchPlots);
  const browsing = searchPlots === undefined;
  const { visible, status } = useViewportPlots(map, browsing, popup?.plot, account);
  const pins = withSelectedPin(browsing ? visible : searchPlots ?? [], selectedPlot);
  const preview = popup && pins.find(({ id }) => id === popup.plot.id);
  useEffect(() => {
    if (popup && !preview) setPopup(null);
  }, [popup, preview]);

  const focusedPlotId = useRef(null);
  useEffect(() => {
    close();
    const latitude = selectedPlot?.Latitude;
    const longitude = selectedPlot?.Longitude;
    if (!isMapPosition({ latitude, longitude })) {
      focusedPlotId.current = null;
      return;
    }
    if (selectedPlot.id === focusedPlotId.current) return;
    focusedPlotId.current = selectedPlot.id;
    const previous = readGardenReturn(selectedPlot.id, key, state?.gardenReturnKey);
    const saved = previous?.cameraKey && readExploreSnapshot(previous.cameraKey).camera;
    map.jumpTo(isMapView(saved) ? saved : { center: [longitude, latitude], zoom: detailZoom });
  }, [map, selectedPlot?.id, selectedPlot?.Latitude, selectedPlot?.Longitude, key, state?.gardenReturnKey, close]);

  return (
    <>
      {pins.map((plot) => (
        <PlotMarker key={plot.id} map={map} plot={plot} selected={plot.id === selectedPlot?.id} restoreFocus={plot.id === focusId ? restoreFocus : undefined} onOpen={toggle} />
      ))}
      {preview && (
        <GardenPreview
          map={map} plot={preview} pins={pins} trigger={popup.trigger}
          plotLink={plotLink} plotUpdateLink={plotUpdateLink} plotReportLink={plotReportLink} account={account} onSelect={select} onClose={close}
        />
      )}
      {basemapReady && browsing && status && <div role='status' aria-live='polite' className={classes.mapStatus}>{status}</div>}
      <MapSelection {...selection} map={map} basemapReady={basemapReady} rememberLocation={rememberLocation} />
    </>
  );
}

export default function MapLibreContainer ({ mode = 'explore', ref, disabled, onCreatePlot, ...props }) {
  const { user, isPending } = useAuthContext();
  const container = useRef(null);
  const [map, setMap] = useState(null);
  const [basemap, setBasemap] = useState('loading');
  const ready = basemap === 'ready';
  useImperativeHandle(ref, () => map, [map]);

  function retry () {
    setBasemap('loading');
    map.setStyle(positron, { diff: false });
  }

  useLayoutEffect(() => {
    setBasemap('loading');
    const instance = new MapLibreMap({
      container: container.current,
      style: positron,
      ...defaultCamera,
      minZoom: defaultCamera.zoom,
      maxZoom,
      maxBounds: cityBounds,
      attributionControl: {},
      dragRotate: false,
      touchPitch: false,
      pitchWithRotate: false,
      maxPitch: 0,
      renderWorldCopies: false,
    });
    instance.touchZoomRotate.disableRotation();
    instance.keyboard.disableRotation();
    instance.addControl(new NavigationControl({ showCompass: false }), mode === 'pick' ? 'top-left' : 'top-right');
    // MapLibre counts failed tiles as loaded. After errors, check what actually
    // rendered once requests settle so a single missing tile needn't block placement.
    let checkCoverage = false;
    instance.on('error', ({ tile, sourceId }) => {
      if (!tile && !sourceId && instance.isStyleLoaded()) return;
      checkCoverage = true;
      setBasemap(tile ? 'loading' : 'failed');
    });
    instance.on('idle', () => {
      if (checkCoverage && !instance.queryRenderedFeatures().length) {
        setBasemap('failed');
        return;
      }
      checkCoverage = false;
      setBasemap('ready');
    });
    setMap(instance);
    return () => { instance.remove(); };
  }, [mode]);

  return (
    <>
      <div className={classes.basemap} ref={container} />
      {map && !isPending && (
        <MapContents
          key={user?.id ?? 'anonymous'}
          {...props} account={user?.id ?? 'anonymous'} mode={mode} map={map} basemapReady={ready} disabled={disabled}
          onCreatePlot={ready ? onCreatePlot : undefined}
        />
      )}
      {basemap === 'loading' && <div className={classes.mapStatus} role='status'>Loading basemap…</div>}
      {basemap === 'failed' && (
        <div className={classes.mapStatus} role='alert'>
          Unable to load the basemap. <Button type='button' size='xs' onClick={retry}>Retry map</Button>
        </div>
      )}
    </>
  );
}
