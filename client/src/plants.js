export function cleanPlantValue (value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function plantDisplayTitle (plant, fallback = 'Unnamed plant') {
  return cleanPlantValue(plant?.plantName) ||
    cleanPlantValue(plant?.commonName) ||
    cleanPlantValue(plant?.latinName) ||
    fallback;
}
