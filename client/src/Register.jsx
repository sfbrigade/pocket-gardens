import { useLocation, useNavigate, useOutletContext } from 'react-router';
import { Alert, Button, Container, Fieldset, Stack, TextInput, Title } from '@mantine/core';
import { hasLength, isEmail, useForm } from '@mantine/form';
import { useMutation } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from './Api';
import { authPath } from './LoginDestination';
import LoginLink from './LoginLink';

export default function Register () {
  useHead({ title: 'Register' });
  const { state } = useLocation();
  const { from } = useOutletContext();
  const navigate = useNavigate();
  const registration = useMutation({
    mutationFn: values => Api.auth.register({ ...values, callbackURL: from }),
  });
  const form = useForm({
    initialValues: { firstName: '', lastName: '', email: state?.email || '' },
    validate: {
      firstName: hasLength({ min: 2, max: 30 }, 'First name must be between 2 and 30 characters long.'),
      lastName: hasLength({ min: 2, max: 30 }, 'Last name must be between 2 and 30 characters long.'),
      email: isEmail('Please enter a valid email address.'),
    },
    onValuesChange: () => registration.reset(),
  });

  function onSubmit (values) {
    registration.mutate(values, {
      onSuccess: () => navigate(authPath('/login', from), {
        state: {
          email: values.email,
          flash: 'Check your inbox for a link to complete registration and log in. If you already have an account, the link will log you in.',
        },
      }),
    });
  }

  return (
    <Container>
      <Title mb='md'>Register</Title>
      <Stack>
        <form onSubmit={form.onSubmit(onSubmit)}>
          <Fieldset disabled={registration.isPending} variant='unstyled'>
            <Stack w={{ base: '100%', xs: 320 }}>
              <TextInput label='First name' autoComplete='given-name' {...form.getInputProps('firstName')} />
              <TextInput label='Last name' autoComplete='family-name' {...form.getInputProps('lastName')} />
              <TextInput type='email' label='Email' autoComplete='email' {...form.getInputProps('email')} />
              <Button type='submit' loading={registration.isPending}>Email me a registration link</Button>
              {registration.error && <Alert color='red'>{registration.error.message}</Alert>}
            </Stack>
          </Fieldset>
        </form>
        <LoginLink from={from} state={{ email: form.values.email }}>Already have an account?</LoginLink>
      </Stack>
    </Container>
  );
}
