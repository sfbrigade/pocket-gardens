export const PLANT_LIBRARY_PAGE_SIZE = 25;
export const MAX_PLANT_SEARCH_LENGTH = 200;
export const MAX_PLANT_LIBRARY_PAGE = Math.floor(2147483647 / PLANT_LIBRARY_PAGE_SIZE) + 1;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidPlantId (id) {
  return typeof id === 'string' && UUID_RE.test(id);
}

export function cleanPlantValue (value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function plantDisplayTitle (plant) {
  return cleanPlantValue(plant?.plantName) ||
    cleanPlantValue(plant?.commonName) ||
    cleanPlantValue(plant?.latinName) ||
    'Unnamed plant';
}

export function normalizePlantSearch (value) {
  const cleaned = (value ?? '').replaceAll('\0', '').trim();
  // Truncation can split a surrogate pair and break URL encoding.
  return cleaned.slice(0, MAX_PLANT_SEARCH_LENGTH).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function parsePlantLibraryParams (searchParams) {
  const search = normalizePlantSearch(searchParams.get('search'));
  const rawPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= MAX_PLANT_LIBRARY_PAGE ? rawPage : 1;
  return { search, page };
}

export function plantLibrarySearch (search, page = 1) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (page > 1) params.set('page', String(page));
  return params;
}

export function plantLibraryHref (search, page = 1) {
  const query = plantLibrarySearch(search, page).toString();
  return query ? `?${query}` : '/admin/plants';
}

export function isUnavailablePlant (error) {
  return [403, 404, 422].includes(error?.response?.status);
}

export function plantingStateLabel (state) {
  return state === 'planned' ? 'Planned' : 'Current';
}

export function gardenCountLabel (count) {
  const total = Number.isInteger(count) && count >= 0 ? count : 0;
  return total === 1 ? '1 garden' : `${total} gardens`;
}
