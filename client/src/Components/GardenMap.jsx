import { Component, lazy, Suspense, useId, useState } from 'react';
import { useDisclosure, useMounted, useResizeObserver } from '@mantine/hooks';
import './GardenMap.css';

import { plotStageLabel, plotStageLabels } from '../plots';

const LeafletContainer = lazy(() => import('./LeafletContainer'));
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

export default function GardenMap (props) {
  const mounted = useMounted();
  const [containerRef, size] = useResizeObserver();
  const [controls, setControls] = useState(null);
  const [legendOpen, { toggle: toggleLegend }] = useDisclosure();
  const legendId = useId();
  return (
    <div className='garden-map-layout'>
      {props.mode !== 'pick' && (
        <>
          <div className='garden-map-legend' data-expanded={legendOpen}>
            <button type='button' aria-label='Map key' title='Map key' aria-controls={legendId} aria-expanded={legendOpen} onClick={toggleLegend}>
              {['active', 'potential', 'paused'].map((stage) => <span key={stage} data-stage={stage} aria-hidden='true'><span className='garden-pin-dot' /></span>)}
            </button>
            <ul id={legendId} role='list' aria-label='Garden stages'>
              {Object.entries(plotStageLabels).map(([stage, label]) => (
                <li key={stage} data-stage={stage}><span className='garden-pin-dot' aria-hidden='true' />{label}</li>
              ))}
              <li><span className='garden-pin-dot' aria-hidden='true' />{plotStageLabel(null)}</li>
            </ul>
          </div>
          <div ref={setControls} className='explore-map-controls' />
        </>
      )}
      <div ref={containerRef} className='garden-map-viewport'>
        <MapErrorBoundary>
          <Suspense fallback={loadingMap}>
            {mounted ? <LeafletContainer {...props} viewportSize={size} exploreControls={controls} /> : loadingMap}
          </Suspense>
        </MapErrorBoundary>
      </div>
    </div>
  );
}
