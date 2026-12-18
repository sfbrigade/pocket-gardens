import { useSearchParams } from 'react-router';
import { Alert, Button, Container, Stack, Title } from '@mantine/core';
import { useHead } from '@unhead/react';

import { loginDestination } from './LoginDestination';
import LoginLink from './LoginLink';
import { magicLinkConfirmationURL } from './auth-session';

export default function EmailLink () {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const callbackError = searchParams.get('error');
  const callbackMessage = callbackError === 'BANNED_USER'
    ? 'Your account has been deactivated.'
    : 'This link is invalid or has expired. Please request a new one.';
  const from = loginDestination(searchParams.get('from'));
  const title = 'Log in with your email link';
  useHead({ title, meta: [{ name: 'referrer', content: 'no-referrer' }] });

  return (
    <Container>
      <Stack w={{ base: '100%', xs: 320 }}>
        <Title>{title}</Title>
        {token && !callbackError
          ? <Button onClick={() => window.location.assign(magicLinkConfirmationURL(token, from))}>Log in</Button>
          : <Alert color='red'>{callbackMessage}</Alert>}
        <LoginLink from={from} />
      </Stack>
    </Container>
  );
}
