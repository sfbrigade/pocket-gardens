import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, Button, Paper, Stack, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import { useDeviceLocation, useExploreLocation } from 'src/ExploreLocation';
import { useLocation } from 'react-router';
import { LocateFixed } from 'lucide-react';
import { LngLat, LngLatBounds, Marker } from 'maplibre-gl';
import { plotsQueryOptions } from '../plots';
import { distanceMetres, isMapPosition } from '../map-location';
import { coordinatesOf, detailZoom, viewportBounds } from './useExploreCamera';
import formButton from 'src/GardenFormButton.module.css';
import classes from './GardenMap.module.css';

const pickerButtonClasses = { root: classes.pickerButton, label: formButton.label };

function pinPosition ({ lat, lng }) {
  return { latitude: lat, longitude: lng };
}

function sameCoordinates (position, other) {
  return position && position.latitude === other.latitude && position.longitude === other.longitude;
}

function NearbyGardens ({ position }) {
  const point = new LngLat(position.longitude, position.latitude);
  const query = useQuery(plotsQueryOptions(coordinatesOf(LngLatBounds.fromLngLat(point, 220))));
  const nearby = (query.data ?? []).map((plot) => ({ plot, distance: distanceMetres(position, plot.Longitude, plot.Latitude) }))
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

function LocationDot ({ map, position }) {
  const [dot] = useState(() => {
    const element = document.createElement('div');
    element.dataset.mapLocation = '';
    element.className = classes.locationDot;
    element.setAttribute('aria-hidden', 'true');
    return new Marker({ element });
  });
  useLayoutEffect(() => {
    const point = new LngLat(position.longitude, position.latitude);
    dot.setLngLat(point);
    const hasAccuracy = Number.isFinite(position.accuracy) && position.accuracy > 0;
    dot.getElement().dataset.hasAccuracy = String(hasAccuracy);
    if (!hasAccuracy) return;
    // Project the GPS radius in metres at the current latitude and zoom.
    const edge = LngLatBounds.fromLngLat(point, position.accuracy).getNorthEast();
    const resize = () => {
      const radius = map.project(edge).x - map.project(point).x;
      dot.getElement().style.setProperty('--accuracy', `${radius * 2}px`);
    };
    resize();
    map.on('zoom', resize);
    return () => { map.off('zoom', resize); };
  }, [map, dot, position]);
  useLayoutEffect(() => {
    dot.addTo(map);
    return () => { dot.remove(); };
  }, [map, dot]);
  return null;
}

function PlacementPin ({ map, position, disabled, placePin, onInvalid }) {
  const [marker] = useState(() => {
    const element = document.createElement('div');
    element.dataset.mapPlacement = '';
    element.className = `${classes.pin} ${classes.placement}`;
    element.title = 'New garden location';
    element.appendChild(document.createElement('span')).className = classes.pinDot;
    return new Marker({ element });
  });
  const onDrag = useEffectEvent(() => {
    const next = pinPosition(marker.getLngLat());
    if (!disabled && isMapPosition(next)) placePin(next);
    else {
      marker.setLngLat([position.longitude, position.latitude]);
      if (!disabled) onInvalid();
    }
  });
  useLayoutEffect(() => {
    const center = [position.longitude, position.latitude];
    marker.setLngLat(center);
    map.jumpTo({ center, zoom: detailZoom });
  }, [map, marker, position.latitude, position.longitude]);
  useLayoutEffect(() => {
    marker.addTo(map);
    marker.on('dragend', onDrag);
    return () => {
      marker.off('dragend', onDrag);
      marker.remove();
    };
  }, [map, marker]);
  useLayoutEffect(() => { marker.setDraggable(!disabled); }, [disabled, marker]);
  return null;
}

function PickerSelection ({ map, position, onPositionChange, disabled = false, basemapReady = true, controls }) {
  const { key: routeKey } = useLocation();
  const { userLocation, locating, message, locate: locateDevice, setMessage } = useDeviceLocation();
  const [nearbyPosition] = useDebouncedValue(position, 800);
  const locationRequested = useRef(false);
  const manualDisabled = disabled || !basemapReady;

  useLayoutEffect(() => () => { locationRequested.current = false; }, [routeKey]);

  function placePin (next) {
    locationRequested.current = false;
    onPositionChange(next);
  }

  const selectPoint = useEffectEvent(({ lngLat, originalEvent }) => {
    if (originalEvent?.target?.closest?.('.maplibregl-marker')) return;
    const next = pinPosition(lngLat);
    if (isMapPosition(next)) placePin(next);
  });
  useEffect(() => {
    if (manualDisabled) return;
    map.on('click', selectPoint);
    return () => { map.off('click', selectPoint); };
  }, [map, manualDisabled]);

  function locate () {
    locationRequested.current = true;
    locateDevice(fix => {
      if (!locationRequested.current || disabled) return;
      locationRequested.current = false;
      onPositionChange(fix);
      // PlacementPin already centers the map when its coordinates change.
      if (sameCoordinates(position, fix)) {
        map.jumpTo({ center: [fix.longitude, fix.latitude], zoom: detailZoom });
      }
    });
  }

  return (
    <>
      {controls && createPortal(
        <Paper p='xs' shadow='sm'>
          <Stack gap='xs'>
            <Button classNames={pickerButtonClasses} size='sm' disabled={disabled} loading={locating} variant='default' onClick={locate}>Use my location</Button>
            <Button classNames={pickerButtonClasses} size='compact-md' disabled={manualDisabled} variant='default' onClick={() => placePin(pinPosition(map.getCenter()))}>Place pin at map center</Button>
            <Text size='sm'>Tap the map to place a pin. Drag the pin to adjust it.</Text>
            {message && <Text size='sm' role='status'>{message}</Text>}
            {position && (sameCoordinates(nearbyPosition, position)
              ? <NearbyGardens position={nearbyPosition} />
              : <Text size='sm' role='status'>Checking nearby gardens…</Text>)}
          </Stack>
        </Paper>, controls
      )}
      {userLocation && <LocationDot map={map} position={userLocation} />}
      {position && <PlacementPin map={map} position={position} disabled={manualDisabled} placePin={placePin} onInvalid={() => setMessage('Keep the pin within this map’s coverage.')} />}
    </>
  );
}

function ExploreSelection ({ map, onCreatePlot, disabled = false, basemapReady = true, controls, onListArea, rememberLocation }) {
  const { key: routeKey } = useLocation();
  const explore = useExploreLocation();
  const { userLocation, locating, message, picking } = explore;
  const locationRequested = useRef(false);
  const lastPlacement = useRef(-Infinity);
  const manualDisabled = disabled || !basemapReady;

  useLayoutEffect(() => () => { locationRequested.current = false; }, [routeKey]);

  const selectPoint = useEffectEvent(({ lngLat, originalEvent }) => {
    if (!picking && originalEvent?.target?.closest?.('.maplibregl-marker')) return;
    const next = pinPosition(lngLat);
    if (!isMapPosition(next)) return;
    if (picking) {
      lastPlacement.current = performance.now();
      rememberLocation();
      explore.pick(next);
    // The same gesture can deliver dblclick after the first tap exits placement mode.
    } else if (performance.now() - lastPlacement.current > 750) onCreatePlot?.(next);
  });
  const selectionEvent = picking ? 'click' : onCreatePlot ? 'dblclick' : null;
  useEffect(() => {
    if (manualDisabled || !selectionEvent) return;
    if (selectionEvent === 'dblclick') map.doubleClickZoom.disable();
    map.on(selectionEvent, selectPoint);
    return () => {
      map.off(selectionEvent, selectPoint);
      if (selectionEvent === 'dblclick') map.doubleClickZoom.enable();
    };
  }, [map, selectionEvent, manualDisabled]);

  function locate () {
    locationRequested.current = true;
    explore.locate(fix => {
      if (!locationRequested.current || disabled) return;
      locationRequested.current = false;
      rememberLocation();
      map.jumpTo({ center: [fix.longitude, fix.latitude], zoom: detailZoom });
    });
  }

  return (
    <>
      {controls && createPortal(
        <>
          <ActionIcon
            className={classes.mapLocate} aria-label='Use my location' title='Use my location'
            disabled={disabled} loading={locating} variant='default' onClick={locate}
          ><LocateFixed size={20} aria-hidden='true' />
          </ActionIcon>
          <div className={classes.mapActions}>
            {(message || picking || explore.origin) && (
              <div className={classes.locationStatus}>
                {picking
                  ? (
                    <>
                      <Text size='sm' role='status'>Tap where you are.</Text>
                      <Button size='sm' variant='default' onClick={() => explore.cancelPicking()}>Cancel</Button>
                    </>
                    )
                  : (
                    <>
                      {message && <Text size='sm' role='status'>{message}</Text>}
                      {explore.failed && (
                        <Button classNames={pickerButtonClasses} size='sm' variant='light' disabled={manualDisabled} onClick={() => explore.startPicking()}>
                          Set where you are by tapping the map
                        </Button>
                      )}
                      {explore.origin && <Button size='compact-md' variant='subtle' onClick={() => explore.clear()}>Clear location</Button>}
                    </>
                    )}
              </div>
            )}
            {onListArea && !picking && (
              <Button
                size='sm' data-map-area className={classes.mapArea} variant='default' disabled={locating} onClick={() => {
                  map.resize();
                  const bounds = viewportBounds(map);
                  if (bounds) onListArea(bounds);
                }}
              >
                List this map area
              </Button>
            )}
          </div>
        </>, controls
      )}
      {userLocation && <LocationDot map={map} position={userLocation} />}
    </>
  );
}

export default function MapSelection ({ mode, ...props }) {
  return mode === 'pick' ? <PickerSelection {...props} /> : <ExploreSelection {...props} />;
}
