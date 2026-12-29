import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import { Alert, Button, Container } from '@mantine/core';
import { useMounted } from '@mantine/hooks';

import PageLoader from 'components/PageLoader';
import { useAuthContext } from './AuthContext';
import { isActiveAdmin } from './auth-session';
import { loginDestination } from './LoginDestination';

export function RequireAuth () {
  const location = useLocation();
  const { user, isPending, profileError, refetchProfile } = useAuthContext();
  if (isPending) return <PageLoader label='Loading session' />;
  if (profileError && !user) {
    return (
      <Container>
        <Alert color='red'>
          {profileError.message || 'Unable to load your account. Please try again.'}
          <Button variant='subtle' onClick={() => refetchProfile()}>Try again</Button>
        </Alert>
      </Container>
    );
  }
  return user ? <Outlet /> : <Navigate to='/login' state={{ from: location }} replace />;
}

export function RequireAdmin () {
  const { user } = useAuthContext();
  return isActiveAdmin(user) ? <Outlet /> : <Navigate to='/' replace />;
}

export function RequireGuest () {
  const { user, profileError } = useAuthContext();
  const { state } = useLocation();
  const [searchParams] = useSearchParams();
  const mounted = useMounted();
  // History state is unavailable during SSR and takes precedence over the query.
  const navigationState = mounted ? state : null;
  const from = loginDestination(navigationState?.from || searchParams.get('from'));
  if (mounted && user && !profileError) return <Navigate to={from} replace />;
  return <Outlet context={{ from, navigationState }} />;
}
