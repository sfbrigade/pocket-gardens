import ReactDOMServer from 'react-dom/server';
import { matchRoutes, StaticRouter } from 'react-router';
import { createHead, UnheadProvider, renderSSRHead } from '@unhead/react/server';

import { buildStaticContext } from './StaticContext';
import StaticContextProvider from './StaticContextProvider';
import { createAppRoutes } from './AppRoutes';
import { isActiveAdmin } from './auth-session';
import App from './App';

// StaticRouter cannot send HTTP redirects. Resolve parent guards before indexes.
function serverRedirect (request, routes) {
  const matches = matchRoutes(routes, request.urlData('path'));
  for (const { route: { handle } } of matches ?? []) {
    if (handle?.auth === 'user' && !request.user) return `/login?${new URLSearchParams({ from: request.url })}`;
    if (handle?.auth === 'admin' && !isActiveAdmin(request.user)) return '/';
    if (handle?.redirectTo) return handle.redirectTo;
  }
}

export async function render (request, reply, staticContext) {
  const context = buildStaticContext(staticContext.context);
  const routes = createAppRoutes({ registrationEnabled: context.env.VITE_FEATURE_REGISTRATION === 'true' });
  const redirect = serverRedirect(request, routes);
  if (redirect) {
    reply.redirect(redirect);
    return;
  }
  staticContext.context = {
    ...context,
    authContext: {
      user: request.user?.toJSON() ?? null,
      session: request.authSession
        ? {
            user: { id: request.user.id },
            session: { id: request.authSession.session.id, userId: request.user.id, expiresAt: request.authSession.session.expiresAt },
          }
        : null
    },
  };
  const head = createHead();
  const html = ReactDOMServer.renderToString(
    <StaticContextProvider value={staticContext.context}>
      <UnheadProvider value={head}>
        <StaticRouter location={request.url}>
          <App />
        </StaticRouter>
      </UnheadProvider>
    </StaticContextProvider>
  );
  return { head: await renderSSRHead(head), html };
}
