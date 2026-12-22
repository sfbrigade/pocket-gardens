import { distance } from '@turf/distance';

export const SAN_FRANCISCO_BOUNDS = [[-122.515, 37.708], [-122.355, 37.833]];
const [[west, south], [east, north]] = SAN_FRANCISCO_BOUNDS;

export function isMapPosition (position) {
  return Number.isFinite(position?.latitude) && Number.isFinite(position?.longitude) &&
    position.latitude >= south && position.latitude <= north &&
    position.longitude >= west && position.longitude <= east;
}

export function distanceMetres (position, longitude, latitude) {
  return distance([position.longitude, position.latitude], [longitude, latitude], { units: 'meters' });
}

export function formatDistance (metres) {
  if (!Number.isFinite(metres) || metres < 0) return;
  if (metres < 5) return '< 10 m away';
  if (metres < 950) return `${Math.round(metres / 10) * 10} m away`;
  if (metres < 9500) return `${(Math.round(metres / 100) / 10).toFixed(1)} km away`;
  return `${Math.round(metres / 1000)} km away`;
}
