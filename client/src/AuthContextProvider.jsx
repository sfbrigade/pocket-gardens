import { useEffect, useMemo, useState, useTransition } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import Api from './Api';
import { authClient } from './auth-client';
import { AuthContext } from './AuthContext';
import { useStaticContext } from './StaticContext';
import { clearAccountQueries, profileKey } from './auth-session';

function AuthContextProvider ({ children }) {
  const { user: initialUser, session: initialSession } = useStaticContext().authContext ?? {};
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [isNavigatingHome, startLogoutNavigation] = useTransition();
  const session = authClient.useSession();
  const [sessionObserved, setSessionObserved] = useState(false);
  const [signedOutSessionId, setSignedOutSessionId] = useState(null);

  // The SDK's server snapshot is pending. Until it settles, logout and the
  // displayed profile must refer to the same session from the request.
  const initial = !sessionObserved && session.isPending && !session.error;
  const sessionId = (initial ? initialSession : session.data)?.session?.id ?? null;
  // A failed refresh can leave the revoked session in the SDK's store.
  const signedOut = signedOutSessionId !== null && signedOutSessionId === sessionId;
  const identity = signedOut ? null : (initial ? initialUser : session.data?.user)?.id ?? null;
  const [observedIdentity, setObservedIdentity] = useState(identity);
  const changingIdentity = observedIdentity !== identity;

  useEffect(() => {
    if (!session.isPending) setSessionObserved(true);
    if (changingIdentity) {
      clearAccountQueries(queryClient);
      setObservedIdentity(identity);
    }
  }, [session.isPending, identity, changingIdentity, queryClient]);

  const profile = useQuery({
    queryKey: profileKey(identity),
    enabled: !!identity && !changingIdentity,
    initialData: !sessionObserved && identity === initialUser?.id ? initialUser : undefined,
    queryFn: async ({ signal }) => {
      const response = await Api.users.me(signal);
      signal.throwIfAborted();
      // Ask the SDK to recheck a missing or mismatched session; application
      // profile data never establishes an authentication identity itself.
      if (response.status === 204 || (response.status === 200 && response.data?.id !== identity)) {
        await session.refetch();
        signal.throwIfAborted();
      }
      if (response.status !== 200 || response.data?.id !== identity) throw new Error('Unable to load your account. Please try again.');
      return response.data;
    },
  });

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

  const user = !changingIdentity && identity ? profile.data ?? null : null;
  const isPending = signOut.isPending || changingIdentity || (session.isPending && !signedOut && !user) || (!!identity && profile.isPending);
  const { error: profileError, refetch: refetchProfile } = profile;
  const value = useMemo(() => ({
    user, isPending, profileError, refetchProfile, signOut,
  }), [user, isPending, profileError, refetchProfile, signOut]);

  return <AuthContext value={value}>{children}</AuthContext>;
}

export default AuthContextProvider;
