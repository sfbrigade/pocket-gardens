import { createContext, startTransition, useContext, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useAuthContext } from 'src/AuthContext';
import { clearExploreSnapshots } from 'src/explore';
import { isMapPosition } from 'src/map-location';

const ExploreLocation = createContext(null);

export function useExploreLocation () {
  return useContext(ExploreLocation);
}

export const LOCATION_ERROR_REASONS = {
  1: 'Location access was denied.',
  2: 'Your position is unavailable.',
  3: 'The request timed out.',
};

function roundOrigin ({ latitude, longitude }) {
  return { latitude: Number(latitude.toFixed(4)), longitude: Number(longitude.toFixed(4)) };
}

export function ExploreLocationProvider ({ children }) {
  const { user } = useAuthContext();
  const [userLocation, setUserLocation] = useState(null);
  const [origin, setOrigin] = useState(null);
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const requestId = useRef(0);

  function updateOrigin (nextOrigin, onOriginChange) {
    // Batch origin and React Router's page-1 reset into one transition.
    startTransition(() => {
      setOrigin(nextOrigin);
      onOriginChange?.();
    });
  }

  function clear (onOriginChange) {
    requestId.current += 1;
    setLocating(false);
    setFailed(false);
    setUserLocation(null);
    setMessage('');
    updateOrigin(null, onOriginChange);
  }

  const lastUser = useRef(user?.id);
  const resetForAccount = useEffectEvent(() => {
    clear();
    clearExploreSnapshots();
  });
  useLayoutEffect(() => {
    if (lastUser.current === user?.id) return;
    lastUser.current = user?.id;
    resetForAccount();
  }, [user?.id]);

  function locate ({ onFix, onOriginChange } = {}) {
    const id = ++requestId.current;
    const hadOrigin = Boolean(origin);
    setFailed(false);
    setLocating(true);
    setMessage('Finding your location…');

    function fail (text) {
      setLocating(false);
      setUserLocation(null);
      setFailed(true);
      setMessage(text);
      updateOrigin(null, hadOrigin ? onOriginChange : undefined);
    }

    function start (enableHighAccuracy) {
      function onError ({ code } = {}) {
        if (requestId.current !== id) return;
        if (code === 3 && enableHighAccuracy) return start(false);
        fail(`Could not use your location. ${LOCATION_ERROR_REASONS[code] ?? 'Location access is unavailable.'}`);
      }

      function onSuccess ({ coords: { latitude, longitude, accuracy } }) {
        if (requestId.current !== id) return;
        const fix = { latitude, longitude, accuracy };
        if (!isMapPosition(fix)) {
          fail('Your location is outside this map. Pan the map to where you are instead.');
          return;
        }
        const rounded = roundOrigin(fix);
        setLocating(false);
        setFailed(false);
        setUserLocation(fix);
        setMessage(`Location found, accurate to about ${Math.round(accuracy)} metres.`);
        updateOrigin(rounded, onOriginChange);
        onFix?.(rounded);
      }

      try {
        navigator.geolocation.getCurrentPosition(onSuccess, onError, { enableHighAccuracy, timeout: 10000 });
      } catch {
        onError();
      }
    }
    start(true);
  }

  function setManualLocation (point, onOriginChange) {
    if (!isMapPosition(point)) {
      setMessage('Move the map into San Francisco to use its center.');
      return false;
    }
    requestId.current += 1;
    setLocating(false);
    setFailed(false);
    setUserLocation(point);
    setMessage('Using map center.');
    updateOrigin(roundOrigin(point), onOriginChange);
    return true;
  }

  return (
    <ExploreLocation value={{ userLocation, origin, locating, message, failed, locate, setManualLocation, clear }}>
      {children}
    </ExploreLocation>
  );
}
