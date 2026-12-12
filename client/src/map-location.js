export const SAN_FRANCISCO_BOUNDS = [[37.708, -122.515], [37.833, -122.355]];

export function isMapPosition (position) {
  return Number.isFinite(position?.latitude) && Number.isFinite(position?.longitude) &&
    position.latitude >= SAN_FRANCISCO_BOUNDS[0][0] && position.latitude <= SAN_FRANCISCO_BOUNDS[1][0] &&
    position.longitude >= SAN_FRANCISCO_BOUNDS[0][1] && position.longitude <= SAN_FRANCISCO_BOUNDS[1][1];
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
