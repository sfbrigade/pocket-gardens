export const basemapStyleUrl = 'https://tiles.openfreemap.org/styles/positron';

export function isMapView (view) {
  const center = view?.center;
  return Array.isArray(center) && center.length === 2 && center.every(Number.isFinite) &&
    Math.abs(center[0]) <= 180 && Math.abs(center[1]) <= 90 &&
    Number.isFinite(view.zoom) && view.zoom >= 0 && view.zoom <= 22;
}

export function currentMapView (map) {
  return { center: map.getCenter().toArray(), zoom: map.getZoom() };
}
