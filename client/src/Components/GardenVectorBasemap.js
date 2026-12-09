import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(workerUrl);

export function mountGardenVectorBasemap (map, onLoad, onFallback) {
  const layer = maplibreGL({
    style: 'https://tiles.openfreemap.org/styles/positron',
    interactive: false,
  });

  // The Leaflet adapter queues this work during resize and zoom, even if the layer is removed before the next frame.
  layer._transitionEnd = () => {
    window.requestAnimationFrame(() => {
      if (!map.hasLayer(layer)) return;
      layer._resizeContainer();
      layer.getMaplibreMap().resize();
      layer._zoomEnd();
    });
  };

  // A pinch can reset the view at the same zoom level without a zoomend event.
  const events = layer.getEvents();
  layer.getEvents = () => ({
    ...events,
    viewreset: () => { if (layer._zooming) layer._zoomEnd(); },
  });

  let attribution;
  function removeLayer () {
    if (!map.hasLayer(layer)) return;
    // The adapter clears its renderer before Leaflet asks for the layer's attribution.
    if (attribution) map.attributionControl?.removeAttribution(attribution);
    // Older adapters assume WebGL initialized, even if the constructor threw.
    if (!layer.getMaplibreMap()) layer.onRemove = () => layer.getContainer()?.remove();
    map.removeLayer(layer);
  }

  try {
    layer.addTo(map);
  } catch {
    removeLayer();
    return;
  }

  const renderer = layer.getMaplibreMap();
  let ready = false;
  renderer.once('load', () => {
    ready = true;
    attribution = layer.getAttribution();
    onLoad();
  });
  renderer.on('error', () => { if (!ready) queueMicrotask(onFallback); });
  renderer.once('webglcontextlost', () => queueMicrotask(() => onFallback(true)));

  return removeLayer;
}
