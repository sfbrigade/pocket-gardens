import { Alert, Button, Fieldset, Stack, TextInput } from '@mantine/core';
import { isEmail, hasLength, useForm } from '@mantine/form';

import { formErrors } from './api-error';

function RegistrationForm ({ onSubmitMutation, initialEmail = '' }) {
  const form = useForm({
    initialValues: {
      firstName: '',
      lastName: '',
      email: initialEmail,
    },
    validate: {
      firstName: hasLength({ min: 2, max: 30 }, 'First name must be between 2 and 30 characters long.'),
      lastName: hasLength({ min: 2, max: 30 }, 'Last name must be between 2 and 30 characters long.'),
      email: isEmail('Please enter a valid email address.'),
    },
  });

  function onSubmit (values) {
    onSubmitMutation.mutate(values, {
      onError: error => form.setErrors(formErrors(error)),
      onSettled: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
    });
  }

  return (
    <form onSubmit={form.onSubmit(onSubmit)}>
      <Fieldset disabled={onSubmitMutation.isPending} variant='unstyled'>
        <Stack w={{ base: '100%', xs: 320 }}>
          {form.errors._form && <Alert color='red'>{form.errors._form}</Alert>}
          <TextInput
            {...form.getInputProps('firstName')}
            key={form.key('firstName')}
            label='First name'
            autoComplete='given-name'
          />
          <TextInput
            {...form.getInputProps('lastName')}
            key={form.key('lastName')}
            label='Last name'
            autoComplete='family-name'
          />
          <TextInput
            {...form.getInputProps('email')}
            key={form.key('email')}
            type='email'
            label='Email'
            autoComplete='email'
          />
          <Button type='submit' loading={onSubmitMutation.isPending}>
            Email me a registration link
          </Button>
        </Stack>
      </Fieldset>
    </form>
  );
}

export default RegistrationForm;
