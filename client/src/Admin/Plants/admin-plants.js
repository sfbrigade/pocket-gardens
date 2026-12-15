import { parsePageParam } from '../admin-pagination.js';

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
  const page = parsePageParam(searchParams);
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

const textFields = ['plantName', 'commonName', 'latinName', 'characteristics', 'careInstructions'];

export function plantFormValues (plant) {
  const values = Object.fromEntries(textFields.map(key => [key, cleanPlantValue(plant?.[key]) ?? '']));
  return { ...values, photos: plant?.photos ?? [] };
}

export function plantPayload (values, plant) {
  const body = {};
  for (const key of textFields) {
    const value = cleanPlantValue(values[key]);
    if (value !== cleanPlantValue(plant?.[key])) body[key] = value;
  }
  const original = plant?.photos ?? [];
  if (original.length !== values.photos.length || values.photos.some((photo, i) => photo.id !== original[i].id)) {
    body.photos = values.photos.map(({ id, upload }) => id ? { id } : { upload });
  }
  return body;
}

export function plantSaveErrors (error) {
  const { status, data } = error.response ?? {};
  if (status === 422 && data?.errors?.length) {
    const errors = {};
    for (const { path, message } of data.errors) {
      const key = textFields.includes(path) || path === 'photos' ? path : '_form';
      errors[key] = [errors[key], message].filter(Boolean).join(' ');
    }
    return errors;
  }
  const message = {
    401: 'Sign in again to save this plant.',
    403: 'Only active staff can save plants.',
    404: 'This plant could not be found. Return to the library to check it.',
  }[status];
  return { _form: message ?? 'We could not confirm the save. Check the Plant Library before trying again.' };
}
