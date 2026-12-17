import { formErrors } from '../../api-error.js';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Alert, Anchor, Button, Container, Fieldset, Group, Loader, Stack, Textarea, TextInput, Title } from '@mantine/core';
import { isEmail, isNotEmpty, useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import { accountSignal } from '../../auth-session';
import Api from 'src/Api';
import { personQueryOptions } from '../People/people-queries';
import InviteAccessField from './InviteAccessField';

function InviteFormFields ({ person, draft }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const personName = person ? ([person.firstName?.trim(), person.lastName?.trim()].filter(Boolean).join(' ') || 'this person') : null;

  const form = useForm({
    initialValues: {
      firstName: person?.firstName ?? '',
      lastName: person?.lastName ?? '',
      email: person?.email ?? '',
      message: draft?.message ?? '',
      intendedRole: draft?.intendedRole ?? 'user',
    },
    validate: {
      firstName: value => isNotEmpty('First name is required.')(value.trim()),
      email: isEmail('Please enter a valid email address.'),
    },
  });

  const onSubmitMutation = useMutation({
    onMutate: () => accountSignal(queryClient),
    mutationFn: (values) => {
      const firstName = values.firstName.trim();
      const lastName = values.lastName.trim();
      const email = values.email.trim();
      const message = values.message.trim();
      return Api.invites.create({
        firstName,
        ...(lastName ? { lastName } : {}),
        email,
        ...(message ? { message } : {}),
        ...(person ? { personId: person.id, intendedRole: values.intendedRole } : {}),
      });
    },
    onSuccess: (_result, _variables, account) => {
      if (account.aborted) return;
      queryClient.invalidateQueries({ queryKey: ['invites'] });
      if (person) queryClient.invalidateQueries({ queryKey: ['people'] });
      navigate('/admin/invites', { state: { flash: 'Invite sent!' } });
    },
    onError: error => form.setErrors(formErrors(error)),
    onSettled: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
  });

  return (
    <form onSubmit={form.onSubmit((values) => onSubmitMutation.mutate(values))}>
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
            label='First name'
          />
          <TextInput
            {...form.getInputProps('lastName')}
            label='Last name'
          />
          <TextInput
            {...form.getInputProps('email')}
            label='Email'
            type='email'
          />
          {person && <InviteAccessField {...form.getInputProps('intendedRole')} />}
          <Textarea
            {...form.getInputProps('message')}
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
  useHead({ title: 'Invite a new User' });
  const { state } = useLocation();
  const [searchParams] = useSearchParams();
  const personId = searchParams.get('personId');

  const { data: person, isLoading, isError } = useQuery({
    ...personQueryOptions(personId),
    enabled: Boolean(personId),
  });

  return (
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
        <InviteFormFields key={person?.id ?? 'new'} person={person ?? null} draft={person ? state : null} />
      )}
    </Container>
  );
}

export default AdminInviteForm;
