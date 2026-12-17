import { formErrors } from './api-error.js';
import { useState } from 'react';
import { Link, useLocation, useOutletContext, useSearchParams } from 'react-router';
import { Alert, Anchor, Box, Button, Container, Fieldset, Radio, Stack, TextInput, Title } from '@mantine/core';
import { hasLength, isEmail, useForm } from '@mantine/form';
import { useMutation } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from './Api';
import { useStaticContext } from './StaticContext';
import { authPath } from './LoginDestination';

function Login () {
  useHead({ title: 'Log in' });
  const staticContext = useStaticContext();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { from, navigationState } = useOutletContext();
  const passwordReset = searchParams.get('passwordReset') === 'success';
  const [selectedLoginMethod, setSelectedLoginMethod] = useState(null);
  const loginMethod = selectedLoginMethod ?? (
    navigationState?.loginMethod === 'password' || passwordReset
      ? 'password'
      : 'magic-link'
  );

  const flash = navigationState?.flash || (passwordReset ? 'Your new password has been saved.' : null);

  const form = useForm({
    initialValues: {
      email: location.state?.email || '',
      password: '',
    },
    validate: {
      email: isEmail('Please enter a valid email address.'),
      password: (value) => loginMethod === 'password'
        ? hasLength({ min: 1 }, 'Enter your password.')(value)
        : null,
    },
    onValuesChange: (values, previous) => {
      if (values.email !== previous.email) {
        form.clearErrors();
        onSubmitMutation.reset();
        verificationMutation.reset();
        magicLinkMutation.reset();
      }
    },
  });

  const onSubmitMutation = useMutation({
    mutationFn: ({ email, password }) => Api.auth.login(email, password),
    onError: error => form.setErrors(formErrors(error)),
    onSettled: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
  });

  const verificationMutation = useMutation({
    mutationFn: () => Api.auth.sendVerificationEmail(form.getValues().email, authPath('/login', from)),
    onError: error => form.setErrors(formErrors(error)),
  });

  const magicLinkMutation = useMutation({
    mutationFn: (email) => Api.auth.sendMagicLink(email, from),
  });

  function onSubmit (values) {
    form.clearErrors();
    verificationMutation.reset();
    magicLinkMutation.reset();
    if (loginMethod === 'password') {
      onSubmitMutation.mutate(values);
    } else {
      magicLinkMutation.mutate(values.email);
    }
  }

  function onLoginMethodChange (value) {
    setSelectedLoginMethod(value);
    form.clearErrors();
    onSubmitMutation.reset();
    verificationMutation.reset();
    magicLinkMutation.reset();
  }

  return (
    <Container>
      <Title mb='md'>Log in</Title>
      <form onSubmit={form.onSubmit(onSubmit)}>
        <Fieldset disabled={onSubmitMutation.isPending || magicLinkMutation.isPending || verificationMutation.isPending} variant='unstyled'>
          <Stack w={{ base: '100%', xs: 320 }}>
            {flash && <Alert>{flash}</Alert>}
            {form.errors._form && <Alert color='red'>{form.errors._form}</Alert>}
            {onSubmitMutation.error?.code === 'EMAIL_NOT_VERIFIED' && (
              <Button
                type='button' variant='light' loading={verificationMutation.isPending} onClick={() => {
                  if (!form.validateField('email').hasError) verificationMutation.mutate();
                }}
              >
                Resend verification email
              </Button>
            )}
            {verificationMutation.isSuccess && <Alert>Please check your email for a verification link.</Alert>}
            <TextInput
              {...form.getInputProps('email')}
              key={form.key('email')}
              label='Email'
              type='email'
              autoComplete='email'
            />
            <Radio.Group label='Login method' value={loginMethod} onChange={onLoginMethodChange}>
              <Stack mt='xs'>
                <Radio value='magic-link' label='Email me a login link' />
                <Radio value='password' label='Log in with password' />
                {loginMethod === 'password' && (
                  <TextInput
                    {...form.getInputProps('password')}
                    key={form.key('password')}
                    label='Password'
                    type='password'
                    autoComplete='current-password'
                  />
                )}
              </Stack>
            </Radio.Group>
            <Button type='submit' loading={onSubmitMutation.isPending || magicLinkMutation.isPending}>
              {loginMethod === 'password' ? 'Log in with password' : 'Email me a login link'}
            </Button>
            {magicLinkMutation.error && <Alert color='red'>{magicLinkMutation.error.message}</Alert>}
            {magicLinkMutation.isSuccess && <Alert>If this email belongs to an eligible account, a login link will arrive shortly. Check your inbox.</Alert>}
            <Box>
              <Anchor component={Link} to={authPath('/passwords/forgot', from)} state={{ email: form.getValues().email }}>Forgot your password?</Anchor>
              {staticContext?.env?.VITE_FEATURE_REGISTRATION === 'true' && (
                <>
                  <br />
                  <Anchor component={Link} to={authPath('/register', from)} state={{ email: form.values.email }}>Need an account?</Anchor>
                </>
              )}
            </Box>
          </Stack>
        </Fieldset>
      </form>
    </Container>
  );
}

export default Login;
