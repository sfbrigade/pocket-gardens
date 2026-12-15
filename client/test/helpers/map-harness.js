import { Map as MapLibreMap, Marker } from 'maplibre-gl';

// jsdom has no WebGL or layout. Keep MapLibre's camera, controls, DOM markers
// and event handlers, but skip GPU rendering and network style requests.
export function setupMapTests (t, onCreate) {
  const size = { width: 800, height: 600 };
  const prototype = MapLibreMap.prototype;
  t.mock.method(prototype, '_setupPainter', function () {
    Object.defineProperties(this.getContainer(), {
      clientWidth: { get: () => size.width },
      clientHeight: { get: () => size.height },
    });
    // Simulate the first rendered frame settling. Tests drive subsequent retries.
    queueMicrotask(() => this.fire('idle'));
    this.painter = {
      context: { gl: { isContextLost: () => false, getExtension: () => null } },
      resize () {},
      overLimit: () => false,
      destroy () {},
    };
  });
  t.mock.method(prototype, '_requestRenderFrame', (callback) => globalThis.requestAnimationFrame(callback));
  t.mock.method(prototype, '_cancelRenderFrame', (id) => globalThis.cancelAnimationFrame(id));
  const style = t.mock.method(prototype, 'setStyle', function (url) {
    if (url) onCreate?.(this);
    return this;
  });
  const markers = new Set();
  const addTo = Marker.prototype.addTo;
  t.mock.method(Marker.prototype, 'addTo', function (map) {
    addTo.call(this, map);
    markers.add(this);
    return this;
  });
  const remove = Marker.prototype.remove;
  t.mock.method(Marker.prototype, 'remove', function () {
    markers.delete(this);
    return remove.call(this);
  });
  const markerForPlot = (id) => [...markers].find((marker) => marker.getElement().querySelector('button')?.dataset.exploreResult === id);
  const pinForPlot = (id) => markerForPlot(id)?.getElement().querySelector('button');
  return { style, markers, size, markerForPlot, pinForPlot };
}
