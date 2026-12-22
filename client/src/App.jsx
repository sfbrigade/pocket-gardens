import { useState } from 'react';
import '@mantine/core/styles.css';
import '@fontsource-variable/public-sans';
import '@fontsource-variable/fraunces';
import '@fontsource/ibm-plex-mono/latin-400.css';
import { AppShell, MantineProvider } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { ModalsProvider } from '@mantine/modals';
import { QueryClientProvider } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import classes from './App.module.css';

import { createQueryClient } from './query-client';

import AuthContextProvider from './AuthContextProvider';
import { useStaticContext } from './StaticContext';
import { ExploreLocationProvider } from 'src/ExploreLocation';
import AppRoutes from './AppRoutes';
import AppTheme, { cssVariablesResolver } from './AppTheme';
import Header from './Header';
import NavigationLinks from './NavigationLinks';

const theme = { ...AppTheme, focusClassName: classes.focusRing };

function App () {
  const [queryClient] = useState(createQueryClient);
  const [opened, { close, toggle }] = useDisclosure();
  const staticContext = useStaticContext();
  const siteTitle = staticContext?.env?.VITE_SITE_TITLE || 'Pocket Gardens';
  useHead({
    titleTemplate: (title) => title && title !== siteTitle ? `${title} - ${siteTitle}` : siteTitle
  });

  return (
    <QueryClientProvider client={queryClient}>
      <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver}>
        <ModalsProvider>
          <AuthContextProvider>
            <AppShell
              classNames={{ root: classes.root, header: classes.header, navbar: classes.navbar, main: classes.main }}
              header={{ height: 56 }}
              navbar={{ width: 300, breakpoint: 'md', collapsed: { desktop: true, mobile: !opened } }}
              padding='md'
            >
              <AppShell.Header>
                <Header opened={opened} close={close} toggle={toggle} siteTitle={siteTitle} />
              </AppShell.Header>
              <AppShell.Navbar aria-label='Mobile navigation' aria-hidden={!opened} hiddenFrom='md'>
                {opened && <NavigationLinks close={close} mobile />}
              </AppShell.Navbar>
              <AppShell.Main px={0}>
                <ExploreLocationProvider><AppRoutes /></ExploreLocationProvider>
              </AppShell.Main>
            </AppShell>
          </AuthContextProvider>
        </ModalsProvider>
      </MantineProvider>
    </QueryClientProvider>
  );
}

export default App;
