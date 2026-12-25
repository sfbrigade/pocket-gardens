import { createContext, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useAuthContext } from 'src/AuthContext';
import { isMapPosition } from 'src/map-location';
import { readExploreSnapshot, saveExploreSnapshot } from 'src/explore';

const ExploreLocation = createContext(null);

export function useExploreLocation () {
  return useContext(ExploreLocation);
}

const reasons = {
  1: 'Location access was denied.',
  2: 'Your position is unavailable.',
  3: 'The request timed out.',
};

// Each picker owns its watch. Only Explore shares a fix between screens.
export function useDeviceLocation () {
  const [userLocation, setUserLocation] = useState(null);
  const [locating, setLocating] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const watch = useRef(null);

  const stop = useCallback(() => {
    if (watch.current?.id != null) navigator.geolocation.clearWatch(watch.current.id);
    watch.current = null;
    setLocating(false);
  }, []);
  useEffect(() => stop, [stop]);

  function locate (onFirstFix) {
    stop();
    setFailed(false);
    setLocating(true);
    let first = true;

    function start (enableHighAccuracy) {
      const request = {};
      watch.current = request;
      function error ({ code } = {}) {
        if (watch.current !== request) return;
        stop();
        if (first && code === 3 && enableHighAccuracy) {
          setLocating(true);
          start(false);
          return;
        }
        setUserLocation(null);
        setFailed(true);
        setMessage(`Could not use your location. ${reasons[code] ?? 'Location access is unavailable.'}`);
      }

      function success ({ coords: { latitude, longitude, accuracy } }) {
        if (watch.current !== request) return;
        setLocating(false);
        const fix = { latitude, longitude, accuracy };
        if (!isMapPosition(fix)) {
          first = true;
          setUserLocation(null);
          setFailed(true);
          setMessage('Your location is outside this map. Choose a point on the map instead.');
          return;
        }
        setFailed(false);
        setUserLocation(fix);
        setMessage(`Location found, accurate to about ${Math.round(accuracy)} metres.`);
        if (first) onFirstFix(fix);
        first = false;
      }

      try {
        request.id = navigator.geolocation.watchPosition(success, error, { enableHighAccuracy, timeout: 10000 });
      } catch {
        error();
      }
    }
    start(true);
  }

  function setPoint (point) {
    stop();
    setFailed(false);
    setMessage(point ? 'Set by hand.' : '');
    setUserLocation(point);
  }

  return { userLocation, locating, message: locating ? 'Finding your location…' : message, failed, stop, locate, setPoint, setMessage };
}

export function ExploreLocationProvider ({ children }) {
  const { user } = useAuthContext();
  const gps = useDeviceLocation();
  const { userLocation, locating, message, failed, stop } = gps;
  const [sortOrigin, setOrigin] = useState(null);
  const origin = userLocation && sortOrigin;
  const [pickPrompt, setPickPrompt] = useState('');
  const cameras = useRef(null);

  const leaveExplore = useCallback(() => {
    stop();
    setPickPrompt('');
  }, [stop]);

  // GPS-centered views would otherwise save the sorting origin to sessionStorage.
  const saveCamera = useCallback((key, camera) => {
    if (!cameras.current) return saveExploreSnapshot(key, { camera });
    const views = cameras.current;
    views.delete(key);
    views.set(key, camera);
    if (views.size > 30) views.delete(views.keys().next().value);
  }, []);
  const readCamera = useCallback(key => cameras.current?.get(key) ?? readExploreSnapshot(key).camera, []);

  function applyOrigin (point) {
    cameras.current ??= new Map();
    const rounded = { latitude: Number(point.latitude.toFixed(4)), longitude: Number(point.longitude.toFixed(4)) };
    setOrigin(rounded);
    setPickPrompt('');
    return rounded;
  }

  function locate (onFix) {
    setPickPrompt('');
    gps.locate(point => {
      // The center can be inferred from viewport requests and shared area URLs.
      const rounded = applyOrigin(point);
      onFix?.(rounded);
    });
  }

  function clear () {
    gps.setPoint(null);
    setOrigin(null);
    setPickPrompt('');
    // Clearing the dot leaves the map centered on the fix until the user pans.
    cameras.current?.clear();
  }

  const clearForAccount = useEffectEvent(clear);
  useLayoutEffect(() => { clearForAccount(); }, [user?.id]);

  function pick (point) {
    if (!isMapPosition(point)) {
      setPickPrompt('That point is outside the supported area. Tap a spot in San Francisco.');
      return false;
    }
    gps.setPoint(point);
    applyOrigin(point);
    return true;
  }

  function startPicking () {
    stop();
    setPickPrompt('Tap where you are.');
  }

  return (
    <ExploreLocation
      value={{
        userLocation,
        locating,
        message: pickPrompt || message,
        failed,
        origin,
        picking: !!pickPrompt,
        locate,
        pick,
        clear,
        startPicking,
        cancelPicking: () => setPickPrompt(''),
        leaveExplore,
        readCamera,
        saveCamera,
      }}
    >
      {children}
    </ExploreLocation>
  );
}
