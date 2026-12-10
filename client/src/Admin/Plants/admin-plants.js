export const PLANT_LIBRARY_PAGE_SIZE = 25;
export const MAX_PLANT_SEARCH_LENGTH = 200;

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
  // Drop a dangling high surrogate if slice() split a surrogate pair.
  return cleaned.slice(0, MAX_PLANT_SEARCH_LENGTH).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
}

export function parsePlantLibraryParams (searchParams) {
  const search = normalizePlantSearch(searchParams.get('search'));
  const rawPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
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
