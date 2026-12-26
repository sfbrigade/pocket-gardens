import { useEffect, useMemo, useState, useTransition } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import Api from './Api';
import { authClient } from './auth-client';
import { AuthContext } from './AuthContext';
import { useStaticContext } from './StaticContext';
import { clearAccountQueries, isActiveUser } from './auth-session';

function AuthContextProvider ({ children }) {
  const { session: initialSession, resolved } = useStaticContext().authContext ?? {};
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [isNavigatingHome, startLogoutNavigation] = useTransition();
  const session = authClient.useSession();
  const [sessionObserved, setSessionObserved] = useState(false);
  const [signedOutSessionId, setSignedOutSessionId] = useState(null);

  // The SDK's server snapshot is pending. Until it settles, logout and the
  // displayed profile must refer to the same session from the request.
  const initial = !sessionObserved && session.isPending && !session.error;
  const snapshot = initial ? initialSession : session.data;
  const sessionId = snapshot?.session?.id ?? null;
  // A failed refresh can leave the revoked session in the SDK's store.
  const signedOut = signedOutSessionId !== null && signedOutSessionId === sessionId;
  const activeUser = !signedOut && isActiveUser(snapshot?.user) ? snapshot.user : null;
  // A role change can revoke access to cached staff data without changing the session ID.
  const identity = activeUser ? `${activeUser.id}:${activeUser.isAdmin}` : null;
  const [observedIdentity, setObservedIdentity] = useState(identity);
  const changingIdentity = observedIdentity !== identity;

  useEffect(() => {
    if (!session.isPending) setSessionObserved(true);
    if (changingIdentity) {
      clearAccountQueries(queryClient);
      setObservedIdentity(identity);
    }
  }, [session.isPending, identity, changingIdentity, queryClient]);

  const { mutate, reset, error: logoutError, context: logoutSessionId, isPending: logoutPending } = useMutation({
    onMutate: () => sessionId,
    mutationFn: () => Api.auth.logout(),
    onSuccess: (_, options, revokedId) => {
      setSignedOutSessionId(revokedId);
      if (!options?.stayOnPage && (!sessionId || sessionId === revokedId)) {
        startLogoutNavigation(() => navigate('/', { replace: true }));
      }
    },
  });
  const loggingOut = logoutPending && (!sessionId || logoutSessionId === sessionId);
  const error = identity && logoutSessionId === sessionId ? logoutError : null;
  const signOut = useMemo(() => ({
    mutate, reset, error, isPending: loggingOut || isNavigatingHome,
  }), [mutate, reset, error, loggingOut, isNavigatingHome]);

  const user = changingIdentity ? null : activeUser;
  const isPending = signOut.isPending || changingIdentity || (session.isPending && !signedOut && !user && !(initial && resolved));
  const profileError = signedOut ? null : session.error;
  const refetchProfile = session.refetch;
  const value = useMemo(() => ({
    user, isPending, profileError, refetchProfile, signOut,
  }), [user, isPending, profileError, refetchProfile, signOut]);

  return <AuthContext value={value}>{children}</AuthContext>;
}

export default AuthContextProvider;
