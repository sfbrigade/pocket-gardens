import { Link } from 'react-router';
import { Anchor, Burger, Group, Text } from '@mantine/core';

import NavigationLinks from './NavigationLinks';

function Header ({ opened, close, toggle, siteTitle }) {
  return (
    <Group px={14} h='100%' align='center' justify='space-between' wrap='nowrap'>
      <Group gap='sm' wrap='nowrap' miw={0}>
        <Anchor component={Link} to='/' onClick={close} c='var(--garden-ink)' ff='var(--garden-display-font)' fw={650} fz='1.2rem' lh={1.2} truncate>
          {siteTitle}
        </Anchor>
        {siteTitle === 'Pocket Gardens' && <Text ff='monospace' c='dimmed' flex='0 0 auto' truncate visibleFrom='lg'>San Francisco</Text>}
      </Group>
      <NavigationLinks close={close} />
      <Burger aria-label={opened ? 'Close navigation' : 'Open navigation'} opened={opened} onClick={toggle} hiddenFrom='md' size='sm' flex='0 0 var(--garden-tap-compact)' h='var(--garden-tap-compact)' />
    </Group>
  );
}

export default Header;
