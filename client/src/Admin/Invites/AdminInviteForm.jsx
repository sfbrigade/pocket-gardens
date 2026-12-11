import { Link, useNavigate, useSearchParams } from 'react-router';
import { Alert, Anchor, Button, Container, Fieldset, Group, Loader, Stack, Textarea, TextInput, Title } from '@mantine/core';
import { isEmail, isNotEmpty, useForm } from '@mantine/form';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Head } from '@unhead/react';

import Api from '../../Api';

function InviteFormFields ({ person }) {
  const navigate = useNavigate();
  const personName = person ? (person.name || [person.firstName, person.lastName].filter(Boolean).join(' ') || 'this person') : null;

  const form = useForm({
    initialValues: {
      firstName: person?.firstName ?? '',
      lastName: person?.lastName ?? '',
      email: person?.email ?? '',
      message: '',
    },
    validate: {
      firstName: isNotEmpty('First name is required.'),
      email: isEmail('Please enter a valid email address.'),
    },
  });

  const onSubmitMutation = useMutation({
    mutationFn: (values) => Api.invites.create({
      firstName: values.firstName,
      ...(values.lastName ? { lastName: values.lastName } : {}),
      email: values.email,
      ...(values.message ? { message: values.message } : {}),
      ...(person ? { personId: person.id } : {}),
    }),
    onSuccess: () => navigate('/admin/invites', { flash: 'Invite sent!' }),
    onError: (errors) => form.setErrors(errors),
    onSettled: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
  });

  return (
    <form onSubmit={form.onSubmit(onSubmitMutation.mutateAsync)}>
      <Fieldset variant='unstyled' disabled={onSubmitMutation.isPending}>
        <Stack w={{ base: '100%', xs: 320 }}>
          {person && (
            <Alert>
              Inviting existing person <b>{personName}</b>. When they accept and verify their email, their account will connect to this person record.
            </Alert>
          )}
          {form.errors._form && <Alert color='red'>{form.errors._form}</Alert>}
          <TextInput
            {...form.getInputProps('firstName')}
            key='firstName'
            label='First name'
          />
          <TextInput
            {...form.getInputProps('lastName')}
            key='lastName'
            label='Last name'
          />
          <TextInput
            {...form.getInputProps('email')}
            key='email'
            label='Email'
            type='email'
          />
          <Textarea
            {...form.getInputProps('message')}
            key='message'
            label='Message'
          />
          <Group>
            <Button type='submit'>
              Submit
            </Button>
          </Group>
        </Stack>
      </Fieldset>
    </form>
  );
}

function AdminInviteForm () {
  const [searchParams] = useSearchParams();
  const personId = searchParams.get('personId');

  const { data: person, isLoading, isError } = useQuery({
    queryKey: ['people', personId],
    queryFn: async () => {
      const response = await Api.people.get(personId);
      return response.data;
    },
    enabled: Boolean(personId),
    retry: false,
  });

  return (
    <>
      <Head>
        <title>Invite a new User</title>
      </Head>
      <Container>
        <Title mb='md'>Invite a new User</Title>
        {personId && isLoading && <Loader />}
        {personId && isError && (
          <Stack>
            <Alert color='red'>Unable to load person for this invitation.</Alert>
            <Anchor component={Link} to='/admin/people'>Back to People</Anchor>
          </Stack>
        )}
        {personId && person?.account && (
          <Stack>
            <Alert>This person already has a linked account ({person.account.email}).</Alert>
            <Anchor component={Link} to={`/admin/people/${person.id}`}>Back to Person</Anchor>
          </Stack>
        )}
        {(!personId || (person && !person.account)) && (
          <InviteFormFields key={person?.id ?? 'new'} person={person ?? null} />
        )}
      </Container>
    </>
  );
}

export default AdminInviteForm;
