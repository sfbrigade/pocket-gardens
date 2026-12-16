import React from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import App from './App';
import { authClient } from './auth-client';
import { defaultValue } from './StaticContext';
import StaticContextProvider from './StaticContextProvider';

export function buildStaticContext (runtimeContext = window.STATIC_CONTEXT) {
  return {
    ...defaultValue,
    ...runtimeContext,
    env: { ...defaultValue.env, ...runtimeContext?.env },
  };
}

export function mountClient ({
  container = document.getElementById('root'),
  runtimeContext = window.STATIC_CONTEXT,
  isProd = import.meta.env.PROD,
  client = authClient,
  head = createHead(),
  hydrate = hydrateRoot,
  create = createRoot,
} = {}) {
  const staticContext = buildStaticContext(runtimeContext);
  if (staticContext.authContext?.session) {
    client.hydrateSession(staticContext.authContext.session);
  }
  const app = (
    <StaticContextProvider value={staticContext}>
      <UnheadProvider head={head}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </UnheadProvider>
    </StaticContextProvider>
  );
  if (isProd && container.firstElementChild) {
    return hydrate(container, app);
  }
  const root = create(container);
  root.render(isProd ? app : <React.StrictMode>{app}</React.StrictMode>);
  return root;
}

if (typeof document !== 'undefined') {
  const container = document.getElementById('root');
  if (container) {
    mountClient({ container });
  }
}
