import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { Alert, Button, Container, Fieldset, Group, Loader, Stack, Text, TextInput, Title } from '@mantine/core';
import { hasLength, useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import Api from 'src/Api';
import { formErrors } from 'src/api-error';
import { authPath } from 'src/LoginDestination';
import { accountSignal } from 'src/auth-session';
import { useAuthContext } from 'src/AuthContext';
import PhotoInput from 'components/PhotoInput';
import { userQueryOptions } from './user-queries';
import UserRoleForm from './UserRoleForm';

function UserForm () {
  const authContext = useAuthContext();
  const params = useParams();
  const userId = params.userId?.toLowerCase() ?? authContext.user.id;
  const editingSelf = userId === authContext.user.id;
  const pageTitle = editingSelf ? 'My Account' : 'Edit Profile';
  useHead({ title: pageTitle });
  if (editingSelf) return <UserEditor key={userId} user={authContext.user} editingSelf pageTitle={pageTitle} />;
  return <OtherUserForm key={userId} userId={userId} pageTitle={pageTitle} />;
}

function OtherUserForm ({ userId, pageTitle }) {
  const query = useQuery(userQueryOptions(userId));

  if (query.isPending) return <Container><Loader aria-label='Loading account' /></Container>;
  if (query.isError && !query.data) return <Container><Alert color='red' title='Unable to load account'><Button variant='subtle' onClick={() => query.refetch()}>Try again</Button></Alert></Container>;
  return <UserEditor user={query.data} pageTitle={pageTitle} />;
}

function UserEditor ({ user, editingSelf, pageTitle }) {
  const authContext = useAuthContext();
  const queryClient = useQueryClient();
  const location = useLocation();
  const [photoStatus, setPhotoStatus] = useState(null);
  const [imageUrl, setImageUrl] = useState(user.imageUrl);

  const form = useForm({
    mode: 'uncontrolled',
    initialValues: { firstName: user.firstName, lastName: user.lastName, image: user.image ?? '' },
    validate: {
      firstName: hasLength({ min: 2, max: 30 }, 'First name must be between 2 and 30 characters long.'),
      lastName: hasLength({ min: 2, max: 30 }, 'Last name must be between 2 and 30 characters long.'),
    },
  });

  const onSubmitMutation = useMutation({
    onMutate: () => accountSignal(queryClient),
    mutationFn: (values) => Api.users.update(user.id, values),
    onSuccess: ({ data }, _variables, account) => {
      if (account.aborted) return;
      if (editingSelf) {
        authContext.refetchProfile();
      } else {
        queryClient.setQueryData(userQueryOptions(user.id).queryKey, data);
      }
      setImageUrl(data.imageUrl);
      form.setValues({ firstName: data.firstName, lastName: data.lastName, image: data.image ?? '' });
      form.resetDirty();
      queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: error => form.setErrors(formErrors(error)),
    onSettled: () => window.scrollTo({ top: 0, behavior: 'smooth' }),
  });

  const saveBlocked = onSubmitMutation.isPending || photoStatus === 'uploading' || photoStatus === 'error';
  return (
    <Container>
      <Title mb='md'>{pageTitle}</Title>
      <form onSubmit={form.onSubmit(values => {
        if (saveBlocked) return;
        const changes = Object.entries(values).filter(([field]) => form.isDirty(field));
        onSubmitMutation.mutate(Object.fromEntries(changes));
      })}
      >
        <Fieldset disabled={onSubmitMutation.isPending} legend='Profile'>
          <Stack w={{ base: '100%', xs: 320 }}>
            {location.state?.flash && <Alert>{location.state?.flash}</Alert>}
            {form.errors?._form && <Alert color='red'>{form.errors._form}</Alert>}
            {onSubmitMutation.isSuccess && <Alert>{editingSelf ? 'Your account has been updated!' : 'Profile updated!'}</Alert>}
            {editingSelf && onSubmitMutation.isSuccess && authContext.profileError && (
              <Alert color='yellow'>
                Your changes are saved, but your session could not refresh.
                <Button type='button' variant='subtle' onClick={() => authContext.refetchProfile()}>Try again</Button>
              </Alert>
            )}
            <PhotoInput
              {...form.getInputProps('image')}
              key={form.key('image')}
              label='Picture'
              valueUrl={imageUrl}
              onStatusChange={setPhotoStatus}
            />
            <TextInput
              {...form.getInputProps('firstName')}
              key={form.key('firstName')}
              label='First name'
            />
            <TextInput
              {...form.getInputProps('lastName')}
              key={form.key('lastName')}
              label='Last name'
            />
            <TextInput value={user.email} label='Email' type='email' readOnly />
            <Group>
              <Button disabled={saveBlocked} type='submit'>Submit</Button>
            </Group>
          </Stack>
        </Fieldset>
      </form>
      {editingSelf && (
        <Fieldset legend='Sign-in options' mt='md'>
          <Stack>
            <Text size='sm'>You can log in with an email link without a password. Add a password if you also want to use password login.</Text>
            <Button component={Link} variant='default' className='password-action' to={authPath('/passwords/forgot', '/account')} state={{ email: user.email }}>
              Set or reset your password
            </Button>
          </Stack>
        </Fieldset>
      )}
      {authContext.user.isAdmin && <UserRoleForm user={user} />}
    </Container>
  );
}

export default UserForm;
