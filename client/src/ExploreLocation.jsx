import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { isMapPosition, roundCoordinate } from 'src/map-location';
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
    setMessage('Finding your location…');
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
        setFailed(true);
        setMessage(`Could not use your location. ${reasons[code] ?? 'Location access is unavailable.'}`);
      }

      function success ({ coords: { latitude, longitude, accuracy } }) {
        if (watch.current !== request) return;
        setLocating(false);
        const fix = { latitude, longitude, accuracy };
        if (!isMapPosition(fix)) {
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
    setMessage(point ? 'Location set by hand.' : '');
    setUserLocation(point);
  }

  return { userLocation, locating, message, failed, stop, locate, setPoint, setMessage };
}

export function ExploreLocationProvider ({ children }) {
  const gps = useDeviceLocation();
  const { stop } = gps;
  const [origin, setOrigin] = useState(null);
  const [picking, setPicking] = useState(false);
  const { pathname } = useLocation();
  const cameras = useRef(null);

  useEffect(() => {
    if (pathname === '/plots/new' || (pathname !== '/' && !/^\/plots\/[^/]+$/.test(pathname))) {
      stop();
      setPicking(false);
    }
  }, [pathname, stop]);

  // A camera centered by GPS would otherwise copy the exact fix to sessionStorage.
  const saveCamera = useCallback((key, camera) => {
    if (cameras.current) cameras.current.set(key, camera);
    else saveExploreSnapshot(key, { camera });
  }, []);
  const readCamera = useCallback(key => cameras.current?.get(key) ?? readExploreSnapshot(key).camera, []);

  function applyOrigin (point) {
    cameras.current = new Map();
    setOrigin({ latitude: roundCoordinate(point.latitude), longitude: roundCoordinate(point.longitude) });
    setPicking(false);
  }

  function locate (onFix) {
    setPicking(false);
    gps.locate(point => {
      applyOrigin(point);
      onFix?.(point);
    });
  }

  function clear () {
    gps.setPoint(null);
    setOrigin(null);
    setPicking(false);
    cameras.current = null;
  }

  function pick (point) {
    gps.setPoint({ ...point, manual: true, accuracy: null });
    applyOrigin(point);
  }

  function startPicking () {
    stop();
    setPicking(true);
  }

  return (
    <ExploreLocation value={{ ...gps, locate, origin, picking, startPicking, cancelPicking: () => setPicking(false), pick, clear, readCamera, saveCamera }}>
      {children}
    </ExploreLocation>
  );
}
