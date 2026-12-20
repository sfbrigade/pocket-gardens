import { Link } from 'react-router';
import { Burger, Group, Text } from '@mantine/core';
import classes from './Header.module.css';

import NavigationLinks from './NavigationLinks';

function Header ({ opened, close, toggle, siteTitle }) {
  return (
    <Group className={classes.header} h='100%' align='center' justify='space-between' wrap='nowrap'>
      <Group gap='sm' wrap='nowrap' className={classes.brand}>
        <Link className={classes.wordmark} to='/' onClick={close}>{siteTitle}</Link>
        {siteTitle === 'Pocket Gardens' && <Text className={classes.place} visibleFrom='lg'>San Francisco</Text>}
      </Group>
      <NavigationLinks close={close} />
      <Burger aria-label={opened ? 'Close navigation' : 'Open navigation'} opened={opened} onClick={toggle} hiddenFrom='md' size='sm' className={classes.burger} />
    </Group>
  );
}

export default Header;
