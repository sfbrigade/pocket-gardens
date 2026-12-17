import { Link, useLocation, useSearchParams } from 'react-router';
import { Anchor, Box, Container, Stack, Title } from '@mantine/core';
import { useHead } from '@unhead/react';

import RegistrationForm from './RegistrationForm';
import { authPath, loginDestination } from './LoginDestination';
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
        <Box>
          <Anchor component={Link} to={authPath('/login', from)} state={{ email: location.state?.email }}>Already have an account?</Anchor>
        </Box>
      </Stack>
    </Container>
  );
}

export default Register;
