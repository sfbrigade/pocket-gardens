import { Component, lazy, Suspense, useId, useState } from 'react';
import { useDisclosure, useMounted } from '@mantine/hooks';
import classes from './GardenMap.module.css';

import { plotStageLabel, plotStageLabels } from '../plots';

const MapLibreContainer = lazy(async () => {
  // Leave room for hydration and the first paint before loading the WebGL bundle.
  if (window.requestIdleCallback) {
    await new Promise(resolve => window.requestIdleCallback(resolve, { timeout: 250 }));
  }
  return import('components/MapLibreContainer');
});
const loadingMap = <div role='status'>Loading map...</div>;

class MapErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError () { return { failed: true }; }

  render () {
    return this.state.failed
      ? <div role='alert'>Unable to load the map. <button type='button' onClick={() => window.location.reload()}>Reload page</button></div>
      : this.props.children;
  }
}

export default function GardenMap ({ ref, ...props }) {
  const mounted = useMounted();
  const [controls, setControls] = useState(null);
  const [legendOpen, { toggle: toggleLegend }] = useDisclosure();
  const legendId = useId();

  return (
    <div data-map-layout className={classes.mapLayout}>
      {props.mode !== 'pick' && (
        <div data-map-legend className={classes.mapLegend} data-expanded={legendOpen}>
          <button type='button' aria-label='Map key' title='Map key' aria-controls={legendId} aria-expanded={legendOpen} onClick={toggleLegend}>
            {['active', 'potential', 'paused'].map((stage) => <span key={stage} data-stage={stage} aria-hidden='true'><span className={classes.pinDot} /></span>)}
          </button>
          <ul id={legendId} role='list' aria-label='Garden stages'>
            {Object.entries(plotStageLabels).map(([stage, label]) => (
              <li key={stage} data-stage={stage}><span className={classes.pinDot} aria-hidden='true' />{label}</li>
            ))}
            <li><span className={classes.pinDot} aria-hidden='true' />{plotStageLabel(null)}</li>
            <li><span className={classes.unconfirmedKey} aria-hidden='true' />Location unconfirmed</li>
          </ul>
        </div>
      )}
      <div ref={setControls} data-map-controls className={props.mode === 'pick' ? classes.pickerControls : classes.browseControls} />
      <div data-map-viewport className={classes.mapViewport}>
        <MapErrorBoundary>
          <Suspense fallback={loadingMap}>
            {mounted ? <MapLibreContainer ref={ref} {...props} controls={controls} /> : loadingMap}
          </Suspense>
        </MapErrorBoundary>
      </div>
    </div>
  );
}
