import { useLocation, useSearchParams } from 'react-router';
import { Container, Stack, Title } from '@mantine/core';
import { useHead } from '@unhead/react';

import RegistrationForm from './RegistrationForm';
import { loginDestination } from './LoginDestination';
import LoginLink from './LoginLink';
import useRegistration from './useRegistration';

function Register () {
  useHead({ title: 'Register' });
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const from = loginDestination(searchParams.get('from'));

  const onSubmitMutation = useRegistration({ from });

  return (
    <Container>
      <Title mb='md'>Register</Title>
      <Stack>
        <RegistrationForm onSubmitMutation={onSubmitMutation} initialEmail={location.state?.email} />
        <LoginLink from={from} state={{ email: location.state?.email }}>Already have an account?</LoginLink>
      </Stack>
    </Container>
  );
}

export default Register;
