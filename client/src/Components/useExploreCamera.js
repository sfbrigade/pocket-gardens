import { useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { LngLat, LngLatBounds } from 'maplibre-gl';
import { useExploreLocation } from '../ExploreLocation.jsx';
import { currentMapView, isMapView } from '../map-view';
import { SAN_FRANCISCO_BOUNDS } from '../map-location';
import { bufferedBounds } from '../plots';

export const defaultCamera = { center: [-122.4194, 37.7749], zoom: 12 };
export const detailZoom = 16;
export const cityBounds = new LngLatBounds(SAN_FRANCISCO_BOUNDS);
const searchMinZoom = 9;
export const maxZoom = 20;

export function coordinatesOf (bounds) {
  return { north: bounds.getNorth(), south: bounds.getSouth(), east: bounds.getEast(), west: bounds.getWest() };
}

export function viewportBounds (map) {
  const bounds = coordinatesOf(map.getBounds());
  if (Object.values(bounds).every(Number.isFinite)) return bounds;
}

const { north, south, east, west } = bufferedBounds(coordinatesOf(cityBounds), 0.5);

// maxBounds forces the entire viewport inside the city, which can zoom past
// distant results on tall or wide screens. Limit just the center during search.
function constrainSearch ({ lng, lat }, zoom) {
  return {
    center: new LngLat(Math.max(west, Math.min(east, lng)), Math.max(south, Math.min(north, lat))),
    zoom: Math.max(searchMinZoom, Math.min(maxZoom, zoom)),
  };
}

export function mapSize (map) {
  const { clientWidth, clientHeight } = map.getContainer();
  return { x: clientWidth, y: clientHeight };
}

function fitSearch (map, bounds, { onlyIfClipped = false } = {}) {
  const container = map.getContainer();
  const layout = container.closest('[data-map-layout]');
  const legend = layout?.querySelector('[data-map-legend]');
  const areaButton = layout?.querySelector('[data-map-area]');
  const viewport = container.getBoundingClientRect();
  const legendInset = legend ? legend.getBoundingClientRect().right - viewport.left : 0;
  const areaInset = areaButton ? viewport.bottom - areaButton.getBoundingClientRect().top : 0;
  const size = mapSize(map);
  let padding = { left: Math.max(24, legendInset + 12), top: 44, right: 66, bottom: Math.max(24, areaInset + 12) };
  if (padding.left + padding.right >= size.x || padding.top + padding.bottom >= size.y) {
    const fallback = Math.min(12, Math.floor(Math.min(size.x, size.y) / 4));
    padding = { left: fallback, top: fallback, right: fallback, bottom: fallback };
  }
  if (onlyIfClipped) {
    const nw = map.project(bounds.getNorthWest());
    const se = map.project(bounds.getSouthEast());
    if (nw.x >= padding.left && nw.y >= padding.top && se.x <= size.x - padding.right && se.y <= size.y - padding.bottom) return;
  }
  map.fitBounds(bounds, { maxZoom: detailZoom, padding, duration: 0 });
}

function shrank (before, after) {
  return !before || after.x < before.x || after.y < before.y;
}

export default function useExploreCamera (map, cameraKey, searchPlots) {
  const { readCamera, saveCamera } = useExploreLocation();
  const applied = useRef(null);
  const locationOverrideKey = useRef(null);
  const searching = searchPlots !== undefined;
  const bounds = useMemo(() => searchPlots?.length
    ? searchPlots.reduce((area, plot) => area.extend([plot.Longitude, plot.Latitude]), new LngLatBounds())
    : null, [searchPlots]);
  const extent = bounds?.toArray().flat().join(',') ?? null;

  const persist = useEffectEvent(() => {
    if (!cameraKey || applied.current?.key !== cameraKey || (searching && !bounds)) return;
    const size = mapSize(map);
    applied.current.size = size;
    saveCamera(cameraKey, { ...currentMapView(map), size, extent });
  });
  const resize = useEffectEvent(() => {
    if (!cameraKey || applied.current?.key !== cameraKey) return;
    const size = mapSize(map);
    const didShrink = shrank(applied.current.size, size);
    applied.current.size = size;
    if (bounds && didShrink) fitSearch(map, bounds, { onlyIfClipped: true });
  });
  useEffect(() => {
    map.on('resize', resize);
    map.on('moveend', persist);
    return () => {
      map.off('resize', resize);
      map.off('moveend', persist);
    };
  }, [map]);

  useEffect(() => {
    if (applied.current?.key !== cameraKey) applied.current = null;
    map.setTransformConstrain(searching ? constrainSearch : null);
    map.setMinZoom(searching ? searchMinZoom : defaultCamera.zoom);
  }, [map, searching, cameraKey]);

  useEffect(() => {
    if (!cameraKey || searchPlots === null) return;
    if (locationOverrideKey.current === cameraKey) {
      // Keep the camera where an explicit location action just centered it.
    } else if (applied.current?.key === cameraKey) {
      if (applied.current.extent === extent) return;
      if (bounds) fitSearch(map, bounds, { onlyIfClipped: true });
    } else {
      const saved = readCamera(cameraKey);
      if (isMapView(saved) && saved.zoom >= map.getMinZoom()) {
        map.jumpTo(saved);
        if (bounds && (saved.extent !== extent || shrank(saved.size, mapSize(map)))) {
          fitSearch(map, bounds, { onlyIfClipped: true });
        }
      } else if (bounds) fitSearch(map, bounds);
      else if (!searching) map.jumpTo(defaultCamera);
    }
    locationOverrideKey.current = null;
    applied.current = { key: cameraKey, extent };
    persist();
  }, [map, cameraKey, searchPlots, searching, bounds, extent, readCamera]);

  return () => {
    // A location request can finish while search or nearby results are still loading.
    if (cameraKey) locationOverrideKey.current = cameraKey;
  };
}
