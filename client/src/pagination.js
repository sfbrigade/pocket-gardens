export const DEFAULT_PAGE_SIZE = 25;

export function parsePageParam (searchParams, maxPage = Number.MAX_SAFE_INTEGER) {
  const rawPage = Number(searchParams.get('page'));
  return Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= maxPage ? rawPage : 1;
}

export function pageParams (page, pageSize = DEFAULT_PAGE_SIZE) {
  return { offset: (page - 1) * pageSize, pageSize };
}

export function totalPages (headers, pageSize = DEFAULT_PAGE_SIZE) {
  return Math.ceil(Number(headers['x-total-count'] ?? 0) / pageSize);
}

// Page changes may reuse rows, but a new search or person must start empty.
export function keepPageWhen (sameScope) {
  return (data, previous) => previous && sameScope(previous.queryKey) ? data : undefined;
}
