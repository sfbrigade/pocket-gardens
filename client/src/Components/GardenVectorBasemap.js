import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(workerUrl);

export function mountGardenVectorBasemap (map, setReady) {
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

  function removeLayer () {
    if (!map.hasLayer(layer)) return;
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
  const timeout = setTimeout(useFallback, 8000);

  function useFallback () {
    clearTimeout(timeout);
    if (!map.hasLayer(layer)) return;
    setReady(false);
    removeLayer();
  }

  renderer.once('load', () => {
    clearTimeout(timeout);
    ready = true;
    setReady(true);
  });
  renderer.on('error', () => { if (!ready) queueMicrotask(useFallback); });
  renderer.once('webglcontextlost', useFallback);

  return () => {
    clearTimeout(timeout);
    removeLayer();
  };
}
