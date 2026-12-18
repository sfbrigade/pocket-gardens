import { Link, useLocation, useNavigate } from 'react-router';
import { Alert, Button, Checkbox, Container, Fieldset, Group, Stack, Textarea, TextInput, Title } from '@mantine/core';
import { isEmail, useForm } from '@mantine/form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import { formErrors } from 'src/api-error';
import { accountSignal } from 'src/auth-session';
import Api from 'src/Api';
import InviteAccessField from 'src/Admin/Invites/InviteAccessField';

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
      inviteNow: false,
      intendedRole: 'user',
      message: '',
    },
    validate: {
      firstName: value => value.trim() ? null : 'Enter a first name.',
      email: value => value.trim() ? isEmail('Enter a valid email address.')(value.trim()) : null,
      _form: (_, { email, phone }) => email.trim() || phone.trim() ? null : 'Enter an email address or phone number.',
    },
  });

  const savePerson = useMutation({
    onMutate: () => accountSignal(queryClient),
    mutationFn: async ({ inviteNow, intendedRole, message, ...details }) => {
      const account = accountSignal(queryClient);
      const { data: person } = await Api.people.create(details);
      if (account.aborted || !inviteNow) return { person };

      const trimmedMessage = message.trim();
      const inviteDraft = {
        intendedRole,
        ...(trimmedMessage ? { message: trimmedMessage } : {}),
      };
      try {
        await Api.invites.create({
          ...inviteDraft,
          personId: person.id,
          firstName: person.firstName,
          ...(person.lastName ? { lastName: person.lastName } : {}),
          email: person.email,
        });
        return { person, inviteSent: true };
      } catch (error) {
        return { person, inviteDraft, inviteError: error.message };
      }
    },
    onSuccess: ({ person, ...inviteState }, _variables, account) => {
      if (account.aborted) return;
      queryClient.invalidateQueries({ queryKey: ['people'] });
      if (inviteState.inviteSent || inviteState.inviteError) {
        queryClient.invalidateQueries({ queryKey: ['invites'] });
      }
      navigate(`/admin/people/${person.id}`, {
        replace: true,
        state: { peopleListQueryString, personSaved: true, ...inviteState },
      });
    },
    onError: error => form.setErrors(formErrors(error)),
  });

  function updateEmail (event) {
    const email = event.currentTarget.value;
    form.setFieldValue('email', email);
    if (!email.trim() && form.values.inviteNow) form.setFieldValue('inviteNow', false);
  }

  const canInvite = Boolean(form.values.email.trim());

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
              onChange={updateEmail}
            />
            <TextInput label='Phone' type='tel' autoComplete='tel' maxLength={30} {...form.getInputProps('phone')} />
            <TextInput label='ZIP code' inputMode='numeric' maxLength={5} {...form.getInputProps('homeZipCode')} />
            <Textarea
              label='Areas they’re usually around'
              description='Use approximate areas such as neighborhoods.'
              maxLength={255}
              {...form.getInputProps('participationAreas')}
            />
            <Checkbox
              label='Send account invitation now'
              description={!canInvite ? 'Add an email to invite now, or save the Person and invite them later.' : undefined}
              disabled={!canInvite}
              {...form.getInputProps('inviteNow', { type: 'checkbox' })}
            />
            {form.values.inviteNow && (
              <>
                <InviteAccessField {...form.getInputProps('intendedRole')} />
                <Textarea label='Invitation message' {...form.getInputProps('message')} />
              </>
            )}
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
