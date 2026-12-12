export function isMapView (view) {
  const center = view?.center;
  return Array.isArray(center) && center.length === 2 && center.every(Number.isFinite) &&
    Math.abs(center[0]) <= 90 && Math.abs(center[1]) <= 180 &&
    Number.isFinite(view.zoom) && view.zoom >= 0 && view.zoom <= 22;
}

// Keep the existing session snapshot format. MapLibre uses longitude first
// and a 512px world at zoom zero, twice the scale of the saved views.
export function cameraOptions ({ center: [lat, lng], zoom }) {
  return { center: [lng, lat], zoom: zoom - 1 };
}

export function currentMapView (map) {
  const { lat, lng } = map.getCenter();
  return { center: [lat, lng], zoom: map.getZoom() + 1 };
}
