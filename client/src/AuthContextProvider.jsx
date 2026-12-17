import { useEffect, useMemo, useState, useTransition } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import Api from './Api';
import { authClient } from './auth-client';
import { authContext } from './AuthContext';
import { useStaticContext } from './StaticContext';
import { clearAccountQueries, profileKey } from './auth-session';

function AuthContextProvider ({ children }) {
  const initialUser = useStaticContext().authContext?.user;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [isNavigatingHome, startLogoutNavigation] = useTransition();
  const session = authClient.useSession();
  const [signedOutSessionId, setSignedOutSessionId] = useState(null);
  // A successful sign-out revokes this session even if the SDK retains its
  // snapshot after a failed refresh. A newly issued session remains authoritative.
  const signedOut = signedOutSessionId !== null && session.data?.session?.id === signedOutSessionId;
  const [sessionObserved, setSessionObserved] = useState(false);
  // The SDK's server snapshot is pending. Retain the request's profile during
  // SSR and initial hydration, then let useSession own the identity.
  const identity = signedOut
    ? null
    : session.isPending && !session.error && !sessionObserved
      ? initialUser?.id ?? null
      : session.data?.user?.id ?? null;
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

  const { mutate, reset, error, isPending: loggingOut } = useMutation({
    onMutate: () => session.data?.session?.id ?? null,
    mutationFn: () => Api.auth.logout(),
    onSuccess: (_, options, sessionId) => {
      setSignedOutSessionId(sessionId);
      if (!options?.stayOnPage) {
        startLogoutNavigation(() => navigate('/', { replace: true }));
      }
    },
  });
  const signOut = useMemo(() => ({
    mutate, reset, error, isPending: loggingOut || isNavigatingHome,
  }), [mutate, reset, error, loggingOut, isNavigatingHome]);

  const user = !changingIdentity && identity ? profile.data ?? null : null;
  const isPending = signOut.isPending || changingIdentity || (session.isPending && !user) || (!!identity && profile.isPending);
  const { error: profileError, refetch: refetchProfile } = profile;
  const value = useMemo(() => ({
    user, isPending, profileError, refetchProfile, signOut,
  }), [user, isPending, profileError, refetchProfile, signOut]);

  return <authContext.Provider value={value}>{children}</authContext.Provider>;
}

export default AuthContextProvider;
