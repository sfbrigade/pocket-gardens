import { useState } from 'react';
import { Link, useLocation, useOutletContext } from 'react-router';
import { Alert, Anchor, Button, Container, Fieldset, Stack, TextInput, Title } from '@mantine/core';
import { isEmail, useForm } from '@mantine/form';
import { useMutation } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from './Api';
import { authPath } from './LoginDestination';

function Login () {
  useHead({ title: 'Log in' });
  const location = useLocation();
  const { from, navigationState } = useOutletContext();
  const [dismissedFlash, setDismissedFlash] = useState(null);
  const magicLinkMutation = useMutation({
    mutationFn: (email) => Api.auth.sendMagicLink(email, from),
  });
  const form = useForm({
    initialValues: { email: location.state?.email || '' },
    validate: { email: isEmail('Please enter a valid email address.') },
    onValuesChange: () => {
      if (navigationState?.flash) setDismissedFlash(navigationState.flash);
      magicLinkMutation.reset();
    },
  });
  const flash = magicLinkMutation.isIdle && navigationState?.flash && navigationState.flash !== dismissedFlash
    ? navigationState.flash
    : null;

  return (
    <Container>
      <Title mb='md'>Log in</Title>
      <form onSubmit={form.onSubmit(({ email }) => {
        if (navigationState?.flash) setDismissedFlash(navigationState.flash);
        magicLinkMutation.mutate(email);
      })}
      >
        <Fieldset disabled={magicLinkMutation.isPending} variant='unstyled'>
          <Stack w={{ base: '100%', xs: 320 }}>
            {flash && <Alert>{flash}</Alert>}
            <TextInput
              {...form.getInputProps('email')}
              label='Email'
              type='email'
              autoComplete='email'
            />
            <Button type='submit' loading={magicLinkMutation.isPending}>
              Email me a login link
            </Button>
            {magicLinkMutation.error && <Alert color='red'>{magicLinkMutation.error.message}</Alert>}
            {magicLinkMutation.isSuccess && <Alert>If this email belongs to an eligible account, a login link will arrive shortly. Check your inbox.</Alert>}
            <Anchor component={Link} to={authPath('/register', from)} state={{ email: form.values.email }}>Need an account?</Anchor>
          </Stack>
        </Fieldset>
      </form>
    </Container>
  );
}

export default Login;
