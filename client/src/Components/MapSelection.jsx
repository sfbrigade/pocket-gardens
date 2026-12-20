import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, Button, Paper, Stack, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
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

export default function MapSelection ({ map, position, onPositionChange, onCreatePlot, mode, disabled = false, basemapReady = true, controls, onListArea, rememberLocation }) {
  const { key: routeKey } = useLocation();
  const [message, setMessage] = useState('');
  const [locating, setLocating] = useState(false);
  const [userLocation, setUserLocation] = useState(null);
  const [nearbyPosition] = useDebouncedValue(position, 800);
  const watch = useRef(null);
  const locationRequested = useRef(false);
  const manualDisabled = disabled || (mode === 'pick' && !basemapReady);

  function keepCurrentView () {
    if (!locationRequested.current) return;
    locationRequested.current = false;
    setLocating(false);
    setMessage('');
  }
  // A location fix from the previous screen may update the dot, but must
  // never move the new screen or overwrite a manually placed pin.
  useLayoutEffect(keepCurrentView, [routeKey]);
  function placePin (next) {
    keepCurrentView();
    onPositionChange(next);
  }

  const selectPoint = useEffectEvent(({ lngLat, originalEvent }) => {
    if (originalEvent?.target?.closest?.('.maplibregl-marker')) return;
    const next = pinPosition(lngLat);
    if (!isMapPosition(next)) return;
    if (mode === 'pick') placePin(next);
    else onCreatePlot?.(next);
  });
  const selectionEvent = mode === 'pick' ? 'click' : onCreatePlot ? 'dblclick' : null;
  useEffect(() => {
    if (manualDisabled || !selectionEvent) return;
    if (selectionEvent === 'dblclick') map.doubleClickZoom.disable();
    map.on(selectionEvent, selectPoint);
    return () => {
      map.off(selectionEvent, selectPoint);
      if (selectionEvent === 'dblclick') map.doubleClickZoom.enable();
    };
  }, [map, selectionEvent, manualDisabled]);

  function stopWatching () {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
  }
  useEffect(() => stopWatching, []);
  const reportLocation = useEffectEvent(({ coords: { latitude, longitude, accuracy } }) => {
    const requested = locationRequested.current;
    locationRequested.current = false;
    setLocating(false);
    const fix = { latitude, longitude, accuracy };
    if (!isMapPosition(fix)) {
      setUserLocation(null);
      setMessage('Your location is outside this map. Choose a point on the map instead.');
      return;
    }
    setUserLocation(fix);
    setMessage(`Location found, accurate to about ${Math.round(accuracy)} metres.`);
    if (!requested || disabled) return;
    if (mode === 'pick') {
      onPositionChange(fix);
      // PlacementPin already centers the map when its coordinates change.
      if (!sameCoordinates(position, fix)) return;
    } else rememberLocation();
    map.jumpTo({ center: [longitude, latitude], zoom: detailZoom });
  });
  function locationError () {
    stopWatching();
    locationRequested.current = false;
    setLocating(false);
    setUserLocation(null);
    setMessage('Could not use your location. Check location access or choose a point on the map.');
  }
  function locate () {
    stopWatching();
    if (!navigator.geolocation) return locationError();
    locationRequested.current = true;
    setLocating(true);
    setMessage('Finding your location…');
    const id = navigator.geolocation.watchPosition(
      (fix) => { if (watch.current === id) reportLocation(fix); },
      () => { if (watch.current === id) locationError(); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
    watch.current = id;
  }
  const locationStatus = message && <Text size='sm' role='status'>{message}</Text>;
  return (
    <>
      {controls && mode === 'pick' && createPortal(
        <Paper p='xs' shadow='sm'>
          <Stack gap='xs'>
            <Button classNames={pickerButtonClasses} size='sm' disabled={disabled} loading={locating} variant='default' onClick={locate}>Use my location</Button>
            <Button classNames={pickerButtonClasses} size='compact-md' disabled={manualDisabled} variant='default' onClick={() => placePin(pinPosition(map.getCenter()))}>Place pin at map center</Button>
            <Text size='sm'>Tap the map to place a pin. Drag the pin to adjust it.</Text>
            {locationStatus}
            {position && (sameCoordinates(nearbyPosition, position)
              ? <NearbyGardens position={nearbyPosition} />
              : <Text size='sm' role='status'>Checking nearby gardens…</Text>)}
          </Stack>
        </Paper>, controls
      )}
      {controls && mode !== 'pick' && createPortal(
        <>
          <ActionIcon
            className={classes.mapLocate} aria-label='Use my location' title='Use my location'
            disabled={disabled} loading={locating} variant='default' onClick={locate}
          ><LocateFixed size={20} aria-hidden='true' />
          </ActionIcon>
          <div className={classes.mapActions}>
            {locationStatus && <div className={classes.locationStatus}>{locationStatus}</div>}
            {onListArea && (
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
      {position && <PlacementPin map={map} position={position} disabled={manualDisabled} placePin={placePin} onInvalid={() => setMessage('Keep the pin within this map’s coverage.')} />}
    </>
  );
}
