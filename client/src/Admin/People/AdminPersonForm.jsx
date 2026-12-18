import { Link, useLocation, useNavigate } from 'react-router';
import { Alert, Button, Container, Fieldset, Group, Stack, Textarea, TextInput, Title } from '@mantine/core';
import { isEmail, useForm } from '@mantine/form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import { formErrors } from 'src/api-error';
import { accountSignal } from 'src/auth-session';
import Api from 'src/Api';

function AdminPersonForm () {
  useHead({ title: 'Add Person' });
  const { state } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const peopleListQueryString = state?.peopleListQueryString ?? '';
  const form = useForm({
    initialValues: {
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      homeZipCode: '',
      participationAreas: '',
    },
    validate: {
      firstName: value => value.trim() ? null : 'Enter a first name.',
      email: value => value.trim() ? isEmail('Enter a valid email address.')(value.trim()) : null,
      _form: (_, { email, phone }) => email.trim() || phone.trim() ? null : 'Enter an email address or phone number.',
    },
  });

  const savePerson = useMutation({
    onMutate: () => accountSignal(queryClient),
    mutationFn: async (details) => {
      const { data: person } = await Api.people.create(details);
      return person;
    },
    onSuccess: (person, _variables, account) => {
      if (account.aborted) return;
      queryClient.invalidateQueries({ queryKey: ['people'] });
      navigate(`/admin/people/${person.id}`, {
        replace: true,
        state: { peopleListQueryString, personSaved: true },
      });
    },
    onError: error => form.setErrors(formErrors(error)),
  });

  return (
    <Container>
      <Title mb='md'>Add Person</Title>
      <form onSubmit={form.onSubmit((values) => savePerson.mutate(values))} noValidate>
        <Fieldset variant='unstyled' disabled={savePerson.isPending}>
          <Stack maw={480}>
            {form.errors._form && <Alert color='red' role='alert'>{form.errors._form}</Alert>}
            <TextInput label='First name' autoComplete='given-name' maxLength={100} required {...form.getInputProps('firstName')} />
            <TextInput label='Last name' autoComplete='family-name' maxLength={100} {...form.getInputProps('lastName')} />
            <TextInput
              label='Email'
              description='Enter an email address, a phone number, or both.'
              type='email'
              autoComplete='email'
              {...form.getInputProps('email')}
            />
            <TextInput label='Phone' type='tel' autoComplete='tel' maxLength={30} {...form.getInputProps('phone')} />
            <TextInput label='ZIP code' inputMode='numeric' maxLength={5} {...form.getInputProps('homeZipCode')} />
            <Textarea
              label='Areas they’re usually around'
              description='Use approximate areas such as neighborhoods.'
              maxLength={255}
              {...form.getInputProps('participationAreas')}
            />
            <Group>
              <Button type='submit' loading={savePerson.isPending}>Save Person</Button>
              <Button component={Link} to={{ pathname: '/admin/people', search: peopleListQueryString }} variant='default'>Cancel</Button>
            </Group>
          </Stack>
        </Fieldset>
      </form>
    </Container>
  );
}

export default AdminPersonForm;
