import { Component, lazy, Suspense, useState } from 'react';
import { useMounted, useResizeObserver } from '@mantine/hooks';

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
  return (
    <div className='garden-map-layout'>
      {props.mode !== 'pick' && <div ref={setControls} className='explore-map-controls' />}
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
