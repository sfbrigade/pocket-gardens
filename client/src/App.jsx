import { Suspense, lazy, useState } from 'react';
import { Routes, Route } from 'react-router';
import '@mantine/core/styles.css';
import '@fontsource-variable/public-sans';
import '@fontsource-variable/fraunces';
import '@fontsource/ibm-plex-mono/latin-400.css';
import { AppShell, Container, Loader, MantineProvider } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { ModalsProvider } from '@mantine/modals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useHead } from '@unhead/react';

import './App.css';
import './GardenForms.css';

import AuthContextProvider from './AuthContextProvider';
import { useStaticContext } from './StaticContext';
import AppRedirects from './AppRedirects';
import AppTheme from './AppTheme';
import Header from './Header';
import NavigationLinks from './NavigationLinks';
import Home from './Home';
import PlotForm from './Plots/PlotForm';
import PlotEditForm from './Plots/PlotEditForm';
import PlotSign from './Plots/PlotSign';
import MaintenanceForm from './Maintenance/MaintenanceForm';
import Login from './Login';
import EmailLink from './EmailLink';
import InvitesRoutes from './Invites/InvitesRoutes';
import PasswordsRoutes from './Passwords/PasswordsRoutes';
import Register from './Register';
import UsersRoutes from './Users/UsersRoutes';

const AdminRoutes = lazy(() => import('./Admin/AdminRoutes'));

function App () {
  const [queryClient] = useState(() => new QueryClient());
  const [opened, { close, toggle }] = useDisclosure();
  const staticContext = useStaticContext();
  const siteTitle = staticContext?.env?.VITE_SITE_TITLE || 'Pocket Gardens';
  useHead({
    title: siteTitle,
    titleTemplate: (title) => title && title !== siteTitle ? `${title} - ${siteTitle}` : siteTitle
  });

  return (
    <QueryClientProvider client={queryClient}>
      <MantineProvider theme={AppTheme}>
        <ModalsProvider>
          <AuthContextProvider>
            <AppShell
              header={{ height: 56 }}
              navbar={{ width: 300, breakpoint: 'md', collapsed: { desktop: true, mobile: !opened } }}
              padding='md'
            >
              <AppShell.Header className='site-shell-header'>
                <Header opened={opened} close={close} toggle={toggle} siteTitle={siteTitle} />
              </AppShell.Header>
              <AppShell.Navbar aria-label='Mobile navigation' aria-hidden={!opened} hiddenFrom='md'>
                {opened && <NavigationLinks close={close} mobile />}
              </AppShell.Navbar>
              <AppShell.Main px={0} className='site-main'>
                <Routes>
                  <Route
                    path='*'
                    element={
                      <AppRedirects>
                        <Routes>
                          <Route path='/' element={<Home />} />
                          <Route path='/plots/new' element={<PlotForm />} />
                          <Route path='/plots/:plotId' element={<Home />} />
                          <Route path='/plots/:plotId/edit' element={<PlotEditForm />} />
                          <Route path='/plots/:plotId/sign' element={<PlotSign />} />
                          <Route path='/plots/:plotId/updates/new' element={<MaintenanceForm />} />
                          <Route path='/plots/:plotId/updates/:recordId/edit' element={<MaintenanceForm />} />
                          <Route path='/plots/*' element={<Home unavailableLink />} />
                          <Route path='/login' element={<Login />} />
                          <Route path='/auth/verify-email' element={<EmailLink key='verify-email' action='verify-email' />} />
                          <Route path='/auth/magic-link' element={<EmailLink key='magic-link' action='magic-link' />} />
                          <Route path='/passwords/*' element={<PasswordsRoutes />} />
                          <Route path='/invites/*' element={<InvitesRoutes />} />
                          {staticContext?.env?.VITE_FEATURE_REGISTRATION === 'true' && <Route path='/register' element={<Register />} />}
                          <Route path='/account/*' element={<UsersRoutes />} />
                          <Route
                            path='/admin/*' element={
                              <Suspense fallback={<Container ta='center'><Loader /></Container>}>
                                <AdminRoutes />
                              </Suspense>
                            }
                          />
                        </Routes>
                      </AppRedirects>
                    }
                  />
                </Routes>
              </AppShell.Main>
            </AppShell>
          </AuthContextProvider>
        </ModalsProvider>
      </MantineProvider>
    </QueryClientProvider>
  );
}

export default App;
