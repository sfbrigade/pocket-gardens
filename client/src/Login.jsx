import { Link, useLocation, useOutletContext } from 'react-router';
import { Alert, Anchor, Box, Button, Container, Fieldset, Stack, TextInput, Title } from '@mantine/core';
import { isEmail, useForm } from '@mantine/form';
import { useMutation } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from './Api';
import { authPath } from './LoginDestination';

function Login () {
  useHead({ title: 'Log in' });
  const location = useLocation();
  const { from, navigationState } = useOutletContext();
  const flash = navigationState?.flash || null;

  const form = useForm({
    initialValues: {
      email: location.state?.email || '',
    },
    validate: {
      email: isEmail('Please enter a valid email address.'),
    },
    onValuesChange: (values, previous) => {
      if (values.email !== previous.email) {
        form.clearErrors();
        magicLinkMutation.reset();
      }
    },
  });

  const magicLinkMutation = useMutation({
    mutationFn: (email) => Api.auth.sendMagicLink(email, from),
  });

  function onSubmit (values) {
    form.clearErrors();
    magicLinkMutation.reset();
    magicLinkMutation.mutate(values.email);
  }

  return (
    <Container>
      <Title mb='md'>Log in</Title>
      <form onSubmit={form.onSubmit(onSubmit)}>
        <Fieldset disabled={magicLinkMutation.isPending} variant='unstyled'>
          <Stack w={{ base: '100%', xs: 320 }}>
            {flash && <Alert>{flash}</Alert>}
            <TextInput
              {...form.getInputProps('email')}
              key={form.key('email')}
              label='Email'
              type='email'
              autoComplete='email'
            />
            <Button type='submit' loading={magicLinkMutation.isPending}>
              Email me a login link
            </Button>
            {magicLinkMutation.error && <Alert color='red'>{magicLinkMutation.error.message}</Alert>}
            {magicLinkMutation.isSuccess && <Alert>If this email belongs to an eligible account, a login link will arrive shortly. Check your inbox.</Alert>}
            <Box>
              <Anchor component={Link} to={authPath('/register', from)} state={{ email: form.values.email }}>Need an account?</Anchor>
            </Box>
          </Stack>
        </Fieldset>
      </form>
    </Container>
  );
}

export default Login;
