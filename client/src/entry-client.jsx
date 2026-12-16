import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { createHead, UnheadProvider } from '@unhead/react/client';

import App from './App';
import { authClient } from './auth-client';
import { buildStaticContext } from './StaticContext';
import StaticContextProvider from './StaticContextProvider';

const container = document.getElementById('root');
const context = buildStaticContext(window.STATIC_CONTEXT);
if (context.authContext?.session) authClient.hydrateSession(context.authContext.session);

const app = (
  <StaticContextProvider value={context}>
    <UnheadProvider head={createHead()}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </UnheadProvider>
  </StaticContextProvider>
);

if (import.meta.env.PROD && container.firstElementChild) {
  hydrateRoot(container, app);
} else {
  createRoot(container).render(import.meta.env.PROD ? app : <StrictMode>{app}</StrictMode>);
}
