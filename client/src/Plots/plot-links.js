import { useStaticContext } from '../StaticContext';

export function publicPlotPath (id) {
  return `/plots/${encodeURIComponent(id)}`;
}

export function usePublicPlotUrl (id) {
  const publicOrigin = useStaticContext()?.publicOrigin;
  const origin = publicOrigin || (typeof window !== 'undefined' ? window.location.origin : undefined);
  if (id && origin) return new URL(publicPlotPath(id), origin).href;
}
