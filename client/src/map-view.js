const key = 'pocket-gardens:explore-view';

export function isMapView (view) {
  const center = view?.center;
  return Array.isArray(center) && center.length === 2 && center.every(Number.isFinite) &&
    Math.abs(center[0]) <= 90 && Math.abs(center[1]) <= 180 &&
    Number.isFinite(view.zoom) && view.zoom >= 0 && view.zoom <= 22;
}

export function currentMapView (map) {
  const { lat, lng } = map.getCenter();
  return { center: [lat, lng], zoom: map.getZoom() };
}

export function readExploreView (plotId, storage) {
  if (!plotId) return null;
  try {
    const view = JSON.parse((storage || window.sessionStorage).getItem(key));
    if (view?.plotId === plotId && isMapView(view)) return view;
  } catch {}
  return null;
}

export function saveExploreView (view, storage) {
  try { (storage || window.sessionStorage).setItem(key, JSON.stringify(view)); } catch {}
}
