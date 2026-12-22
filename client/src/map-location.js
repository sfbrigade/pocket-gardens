export const SAN_FRANCISCO_BOUNDS = [[-122.515, 37.708], [-122.355, 37.833]];
const [[west, south], [east, north]] = SAN_FRANCISCO_BOUNDS;

export function isMapPosition (position) {
  return Number.isFinite(position?.latitude) && Number.isFinite(position?.longitude) &&
    position.latitude >= south && position.latitude <= north &&
    position.longitude >= west && position.longitude <= east;
}

// Address suggestions can run on a recovered draft before the map is opened.
// Keep the haversine calculation independent of the map bundle.
export function distanceMetres (position, longitude, latitude) {
  const radians = Math.PI / 180;
  const dLat = (latitude - position.latitude) * radians;
  const dLng = (longitude - position.longitude) * radians;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(position.latitude * radians) * Math.cos(latitude * radians) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function roundCoordinate (value) {
  return Number(value.toFixed(4));
}

export function formatDistance (metres) {
  if (!Number.isFinite(metres) || metres < 0) return;
  if (metres < 5) return '< 10 m away';
  if (metres < 950) return `${Math.round(metres / 10) * 10} m away`;
  if (metres < 9500) return `${(Math.round(metres / 100) / 10).toFixed(1)} km away`;
  return `${Math.round(metres / 1000)} km away`;
}
