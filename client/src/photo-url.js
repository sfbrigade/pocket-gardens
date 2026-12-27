export function photoVariantUrl (url, width) {
  if (!url?.startsWith('/api/assets/')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${width}`;
}
