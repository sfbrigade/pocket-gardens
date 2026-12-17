import { Link, useParams, useSearchParams } from 'react-router';
import { Alert, Anchor, Button, Container, Stack, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from '../Api';
import { useAuthContext } from '../AuthContext';
import RegistrationForm from '../RegistrationForm';
import { loginDestination } from '../LoginDestination';
import LoginLink from '../LoginLink';
import useRegistration from '../useRegistration';

function Invite () {
  useHead({ title: 'You\'re Invited' });
  const { user, signOut } = useAuthContext();
  const { inviteId } = useParams();
  const [searchParams] = useSearchParams();
  const from = loginDestination(searchParams.get('from'));

  const { data: invite, isPending, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['invite', inviteId],
    queryFn: () => Api.invites.get(inviteId).then(response => response.data),
    retry: (count, error) => ![404, 410, 422].includes(error.response?.status) && count < 2,
  });

  const unavailable = [404, 410, 422].includes(error?.response?.status);

  const onSubmitMutation = useRegistration({ from, inviteId });

  return (
    <Container>
      <Title mb='md'>You&apos;re Invited</Title>
      <Stack>
        {isPending && <Alert>Loading invitation...</Alert>}
        {isError && (
          <Alert color='red'>
            {unavailable ? 'This invitation link is invalid, has already been used, or is no longer available. Ask an administrator for a new invitation.' : 'Unable to load this invitation. Please try again.'}
          </Alert>
        )}
        {isError && !unavailable && <Button loading={isFetching} onClick={() => refetch()}>Try again</Button>}
        {!isError && invite && (user
          ? (
            <>
              <Alert>You are signed in as {user.email}. Log out before accepting an invitation for another account.</Alert>
              {signOut.error && <Alert color='red'>{signOut.error._form || 'Unable to log out. Please try again.'}</Alert>}
              <Button loading={signOut.isPending} onClick={() => signOut.mutate({ stayOnPage: true })}>Log out to accept invitation</Button>
            </>
            )
          : <RegistrationForm onSubmitMutation={onSubmitMutation} initialEmail={invite.email} />)}
        {user
          ? <Anchor component={Link} w='fit-content' to='/account'>Back to your account</Anchor>
          : <LoginLink from={from} />}
      </Stack>
    </Container>
  );
}
export default Invite;
