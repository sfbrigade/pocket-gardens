export function parsePageParam (searchParams) {
  const rawPage = Number(searchParams.get('page'));
  return Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
}
