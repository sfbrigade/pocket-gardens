import { Link, NavLink, useMatch } from 'react-router';
import { Alert, Anchor, Avatar, Group, Menu, Stack, Text } from '@mantine/core';
import classes from './NavigationLinks.module.css';

import { isActiveAdmin } from './auth-session';
import { useAuthContext } from './AuthContext';
import PocketGardensLinks from './Components/PocketGardensLinks';

export default function NavigationLinks ({ close, mobile = false }) {
  const { user, signOut } = useAuthContext();
  const gardenRoute = useMatch('/plots/*');
  const Layout = mobile ? Stack : Group;

  return (
    <Layout className={classes.navigation} component={mobile ? undefined : 'nav'} aria-label={mobile ? undefined : 'Site navigation'} p={mobile ? 'md' : undefined} gap={mobile ? 'xs' : 'sm'} visibleFrom={mobile ? undefined : 'md'}>
      <Anchor component={NavLink} to='/' end data-section-active={!!gardenRoute || undefined} onClick={close}>Explore</Anchor>
      <PocketGardensLinks onClick={close} />
      {user
        ? (
            <>
              {isActiveAdmin(user) && (mobile
                ? (
                    <>
                      <Anchor component={NavLink} to='/admin/care-offers' onClick={close}>Care Offers</Anchor>
                      <Anchor component={NavLink} to='/admin/people' onClick={close}>People</Anchor>
                      <Anchor component={NavLink} to='/admin/plants' onClick={close}>Plant Library</Anchor>
                      <Anchor component={NavLink} to='/admin/users' onClick={close}>Users</Anchor>
                      <Anchor component={NavLink} to='/admin/visitor-reports' onClick={close}>Visitor reports</Anchor>
                    </>
                  )
                : (
                    <Menu trigger='hover' transitionProps={{ exitDuration: 0 }} withinPortal>
                      <Menu.Target>
                        <Anchor component={NavLink} to='/admin' onClick={close}>Admin</Anchor>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item component={Link} to='/admin/care-offers' onClick={close}>Care Offers</Menu.Item>
                        <Menu.Item component={Link} to='/admin/people' onClick={close}>People</Menu.Item>
                        <Menu.Item component={Link} to='/admin/plants' onClick={close}>Plant Library</Menu.Item>
                        <Menu.Item component={Link} to='/admin/users' onClick={close}>Users</Menu.Item>
                        <Menu.Item component={Link} to='/admin/visitor-reports' onClick={close}>Visitor reports</Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  ))}
              <Group gap='xs' wrap='nowrap'>
                <Text component='span' display='block' truncate maw='12rem'>Hello, <Anchor component={NavLink} to='/account' onClick={close}>{user.firstName}!</Anchor></Text>
                {user.imageUrl && <Avatar src={user.imageUrl} />}
              </Group>
              <Anchor component='button' type='button' disabled={signOut.isPending} onClick={() => signOut.mutate(undefined, { onSuccess: close })}>
                {signOut.isPending ? 'Logging out…' : 'Log out'}
              </Anchor>
            </>
          )
        : <Anchor component={NavLink} to='/login' onClick={close}>Log in</Anchor>}
      {signOut.error && (
        <Alert
          {...(mobile ? {} : { pos: 'absolute', top: '100%', left: 0, right: 0 })}
          color='red'
          withCloseButton
          onClose={() => signOut.reset()}
        >
          {signOut.error.message || 'Unable to log out. Please try again.'}
        </Alert>
      )}
    </Layout>
  );
}
