export function parsePageParam (searchParams) {
  const rawPage = Number(searchParams.get('page'));
  return Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
}

// Page changes may reuse rows, but a new search or person must start empty.
export function keepPageWhen (sameScope) {
  return (data, previous) => previous && sameScope(previous.queryKey) ? data : undefined;
}
