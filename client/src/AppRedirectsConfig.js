import { matchPath } from 'react-router';

export const ADMIN_AUTH_PROTECTED_PATHS = ['/admin/*'];
export const AUTH_PROTECTED_PATHS = ['/account/*'];
const PROTECTED_PATHS = [...ADMIN_AUTH_PROTECTED_PATHS, ...AUTH_PROTECTED_PATHS];
export const REDIRECTS = [
  ['/admin', '/admin/users'],
  ['/passwords', '/passwords/forgot'],
];

export function isActiveAdmin (user) {
  return Boolean(user?.isAdmin && user.emailVerified && !user.banned);
}

export function isProtectedPath (pathname) {
  return PROTECTED_PATHS.some(pattern => matchPath(pattern, pathname));
}

export function handleRedirects (authContext, location, pathname, handler) {
  let match;
  for (const pattern of ADMIN_AUTH_PROTECTED_PATHS) {
    match = matchPath(pattern, pathname);
    if (match) {
      if (!authContext.user) {
        return handler('/login', { from: location });
      } else if (!isActiveAdmin(authContext.user)) {
        return handler('/');
      }
      break;
    }
  }
  if (!match) {
    for (const pattern of AUTH_PROTECTED_PATHS) {
      match = matchPath(pattern, pathname);
      if (match) {
        if (!authContext.user) {
          return handler('/login', { from: location });
        }
        break;
      }
    }
  }
  for (const redirect of REDIRECTS) {
    let [src, dest] = redirect;
    match = matchPath(src, pathname);
    if (match) {
      if (match.params) {
        for (const key of Object.keys(match.params)) {
          dest = dest.replace(`:${key}`, match.params[key]);
        }
      }
      if (dest !== src) {
        return handler(dest);
      }
      break;
    }
  }
  return false;
}
