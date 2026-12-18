import ReactDOMServer from 'react-dom/server';
import { matchRoutes, StaticRouter } from 'react-router';
import { createHead, UnheadProvider, renderSSRHead } from '@unhead/react/server';

import { buildStaticContext, StaticContext } from './StaticContext';
import { getAppRoutes } from './AppRoutes';
import { isActiveAdmin, isActiveUser } from './auth-session';
import { authPath } from './LoginDestination';
import App from './App';

// StaticRouter cannot send HTTP redirects. Resolve parent guards before indexes.
function serverRedirect (request, routes) {
  const matches = matchRoutes(routes, request.urlData('path'));
  for (const { route: { handle } } of matches ?? []) {
    if (handle?.auth === 'user' && !isActiveUser(request.user)) return authPath('/login', request.url);
    if (handle?.auth === 'admin' && !isActiveAdmin(request.user)) return '/';
    if (handle?.redirectTo) return handle.redirectTo;
  }
}

export async function render (request, reply, staticContext) {
  const context = buildStaticContext(staticContext.context);
  const redirect = serverRedirect(request, getAppRoutes(context.env));
  if (redirect) {
    reply.redirect(redirect);
    return;
  }
  const user = request.user?.toJSON() ?? null;
  staticContext.context = {
    ...context,
    authContext: {
      session: request.authSession && isActiveUser(user)
        ? {
            user,
            session: { id: request.authSession.session.id, userId: request.user.id, expiresAt: request.authSession.session.expiresAt },
          }
        : null
    },
  };
  const head = createHead();
  const html = ReactDOMServer.renderToString(
    <StaticContext value={staticContext.context}>
      <UnheadProvider value={head}>
        <StaticRouter location={request.url}>
          <App />
        </StaticRouter>
      </UnheadProvider>
    </StaticContext>
  );
  return { head: await renderSSRHead(head), html };
}
