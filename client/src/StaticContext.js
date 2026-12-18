import { createContext, useContext } from 'react';

export const StaticContext = createContext();

export function buildStaticContext (context) {
  return {
    authContext: { session: null },
    ...context,
    env: {
      VITE_SITE_TITLE: import.meta.env.VITE_SITE_TITLE,
      VITE_FEATURE_REGISTRATION: import.meta.env.VITE_FEATURE_REGISTRATION,
      VITE_PHOTON_BASE_URL: import.meta.env.VITE_PHOTON_BASE_URL,
      ...context?.env,
    },
  };
}

export function useStaticContext () {
  return useContext(StaticContext);
}
