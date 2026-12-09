import { expect, it, vi } from 'vitest';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import { mountGardenVectorBasemap } from '../src/Components/GardenVectorBasemap';

vi.mock('@maplibre/maplibre-gl-leaflet', () => ({ maplibreGL: vi.fn() }));
vi.mock('maplibre-gl', () => ({ setWorkerUrl: vi.fn() }));

it('clears vector attribution when a loaded basemap loses its context', async () => {
  const listeners = new Map();
  const renderer = {
    once: (event, handler) => listeners.set(event, handler),
    on: (event, handler) => listeners.set(event, handler),
  };
  const layer = {
    addTo: vi.fn(),
    getEvents: () => ({}),
    getMaplibreMap: () => renderer,
    getAttribution: vi.fn(() => 'Vector tiles'),
  };
  const map = {
    hasLayer: () => true,
    removeLayer: vi.fn(),
    attributionControl: { removeAttribution: vi.fn() },
  };
  maplibreGL.mockReturnValue(layer);
  const onLoad = vi.fn();
  const fallback = vi.fn(() => unmount());
  const unmount = mountGardenVectorBasemap(map, onLoad, fallback);
  listeners.get('load')();
  expect(onLoad).toHaveBeenCalledOnce();

  // MapLibre drops the style before notifying listeners of context loss.
  layer.getAttribution.mockReturnValue('');
  listeners.get('webglcontextlost')();
  expect(map.removeLayer).not.toHaveBeenCalled();
  await Promise.resolve();

  expect(fallback).toHaveBeenCalledWith(true);
  expect(map.attributionControl.removeAttribution).toHaveBeenCalledWith('Vector tiles');
  expect(map.removeLayer).toHaveBeenCalledWith(layer);
});
