import { EXPLORE_PAGE_SIZE } from './plots.js';

export const MAX_SEARCH_LENGTH = 200;
export const MAX_EXPLORE_PAGE = Math.floor(2147483647 / EXPLORE_PAGE_SIZE) + 1;

function exploreArea (value) {
  const parts = value?.split(',');
  if (parts?.length !== 4 || parts.some((part) => !part.trim())) return;
  const [north, south, east, west] = parts.map(Number);
  if ([north, south, east, west].every(Number.isFinite) &&
      north <= 90 && south >= -90 && north >= south && east <= 180 && west >= -180 && east >= west) {
    return { north, south, east, west };
  }
}

export function exploreParams (search) {
  const params = new URLSearchParams(search);
  const text = (params.get('q') ?? '').replaceAll('\0', '').trim();
  // Truncation can split a surrogate pair and prevent URL encoding.
  const query = text.slice(0, MAX_SEARCH_LENGTH).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
  const view = params.get('view') === 'list' ? 'list' : 'map';
  const page = Number(params.get('page'));
  return {
    query,
    view,
    area: query ? undefined : exploreArea(params.get('area')),
    page: Number.isSafeInteger(page) && page >= 1 && page <= MAX_EXPLORE_PAGE ? page : 1,
  };
}

export function explorePath ({ query, view, area, page }) {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  else if (area) params.set('area', [area.north, area.south, area.east, area.west].join(','));
  if (view === 'list') params.set('view', 'list');
  if (page > 1) params.set('page', String(page));
  return params.size ? `/?${params}` : '/';
}

export function exploreOrigin (state) {
  const origin = state?.exploreReturn;
  if (typeof origin?.key !== 'string' || typeof origin.path !== 'string' ||
    (origin.path !== '/' && !origin.path.startsWith('/?'))) return null;
  const { key, path, backSteps, canPop } = origin;
  const steps = Number.isSafeInteger(backSteps) && backSteps > 0 ? backSteps : (canPop === true ? 1 : 0);
  return { key, path, backSteps: steps };
}

export function exploreLinkOptions (origin, { replace = false } = {}) {
  if (!origin) return { replace };
  const backSteps = replace || !origin.backSteps ? origin.backSteps : origin.backSteps + 1;
  return { replace, state: { exploreReturn: { ...origin, backSteps } } };
}

export function gardenReturnOptions (state, options) {
  const link = exploreLinkOptions(exploreOrigin(state), options);
  if (typeof state?.gardenReturnKey === 'string') {
    link.state = { ...link.state, gardenReturnKey: state.gardenReturnKey };
  }
  return link;
}

export function returnToExplore (navigate, origin) {
  if (origin?.backSteps > 0) navigate(-origin.backSteps);
  else if (origin) navigate(origin.path, { replace: true, state: { exploreEntry: origin.key } });
  else navigate('/');
}

export function exploreBackLink (navigate, origin) {
  return {
    to: origin?.path ?? '/',
    onClick: (event) => {
      if (!origin || !plainLinkClick(event)) return;
      event.preventDefault();
      returnToExplore(navigate, origin);
    },
  };
}

export function plainLinkClick (event) {
  return !event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

const snapshotKey = 'pocket-gardens:explore-snapshots:v2';

function exploreSnapshots () {
  try {
    return new Map(JSON.parse(window.sessionStorage.getItem(snapshotKey)));
  } catch { return new Map(); }
}

export function readExploreSnapshot (key) {
  return exploreSnapshots().get(key) ?? {};
}

export function readGardenReturn (plotId, entryKey, sourceKey) {
  const snapshots = exploreSnapshots();
  const entry = snapshots.get(entryKey)?.gardenReturn;
  if (entry?.plotId === plotId) return entry;
  const source = snapshots.get(sourceKey)?.gardenReturn;
  if (source?.plotId === plotId) return source;
}

export function saveExploreSnapshot (key, patch) {
  try {
    const snapshots = exploreSnapshots();
    const next = { ...snapshots.get(key), ...patch };
    snapshots.delete(key);
    snapshots.set(key, next);
    window.sessionStorage.setItem(snapshotKey, JSON.stringify([...snapshots].slice(-30)));
  } catch { /* Explore works when browser storage is unavailable. */ }
}

export function clearExploreSnapshots () {
  try {
    window.sessionStorage.removeItem(snapshotKey);
  } catch { /* Ignore when browser storage is unavailable. */ }
}
