import { Alert, Button, Center, Loader } from '@mantine/core';

import { Link, useLocation } from 'react-router';
import { authPath } from 'src/LoginDestination';
import { useAuthContext } from 'src/AuthContext';

export function UnavailableGarden ({ children }) {
  const { user, isPending } = useAuthContext();
  const location = useLocation();
  return (
    <Alert color='red' role='alert'>
      {children}
      {!isPending && !user && (
        <div>Archived gardens require an account. <Button variant='subtle' component={Link} to={authPath('/login', location)}>Sign in</Button></div>
      )}
    </Alert>
  );
}

export default function PlotLoadStatus ({ query, unavailable }) {
  if (unavailable) return <UnavailableGarden>This garden link is unavailable.</UnavailableGarden>;
  if (query.isPending) return <Center><Loader aria-label='Loading garden details' /></Center>;
  if (query.isError) {
    return (
      <Alert color='red' role='alert' title='Unable to load garden'>
        <Button variant='subtle' loading={query.isFetching} onClick={() => query.refetch()}>Try again</Button>
      </Alert>
    );
  }
  return null;
}
