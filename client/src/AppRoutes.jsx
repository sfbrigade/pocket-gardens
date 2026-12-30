import { Component, Suspense, lazy } from 'react';
import { createRoutesFromElements, Navigate, Route, useLocation, useRoutes } from 'react-router';
import { Alert, Button, Container } from '@mantine/core';

import PageLoader from 'components/PageLoader';
import { RequireAdmin, RequireAuth, RequireGuest } from './RouteGuards';
import Home from './Home';
import Login from './Login';
import Register from './Register';
import EmailLink from './EmailLink';

function lazyRoute (path, loader) {
  let Page = lazy(loader);
  async function preload () {
    Page = (await loader()).default;
  }
  const props = path ? { path } : { index: true };
  return <Route {...props} Component={() => <Page />} handle={{ preload }} />;
}

const loadMaintenanceForm = () => import('src/Maintenance/MaintenanceForm');

function indexRedirect (to) {
  return <Route index handle={{ redirectTo: to }} element={<Navigate to={to} replace />} />;
}

export const appRoutes = createRoutesFromElements(
  <>
    <Route path='/' element={<Home />} />
    {lazyRoute('/plots/new', () => import('src/Plots/PlotForm'))}
    <Route path='/plots/:plotId' element={<Home />} />
    {lazyRoute('/plots/:plotId/edit', () => import('src/Plots/PlotEditForm'))}
    {lazyRoute('/plots/:plotId/sign', () => import('src/Plots/PlotSign'))}
    {lazyRoute('/plots/:plotId/report', () => import('src/VisitorReports/VisitorReportForm'))}
    {lazyRoute('/plots/:plotId/updates/new', loadMaintenanceForm)}
    {lazyRoute('/plots/:plotId/updates/:recordId/edit', loadMaintenanceForm)}
    {lazyRoute('/plots/:plotId/plants/edit', () => import('src/Plots/PlotPlantsEditForm'))}
    {lazyRoute('/plots/:plotId/plants/:plantId', () => import('src/Plots/PlotPlantDetail'))}
    <Route path='/plots/*' element={<Home unavailableLink />} />
    <Route element={<RequireGuest />}>
      <Route path='/login' element={<Login />} />
      <Route path='/register' element={<Register />} />
    </Route>
    <Route path='/auth/magic-link' element={<EmailLink />} />
    <Route element={<RequireAuth />} handle={{ auth: 'user' }}>
      <Route path='/account'>
        {lazyRoute(null, () => import('src/Users/UserForm'))}
        <Route path='*' element={null} />
      </Route>
      <Route path='/admin' element={<RequireAdmin />} handle={{ auth: 'admin' }}>
        {indexRedirect('/admin/users')}
        {lazyRoute('*', () => import('src/Admin/AdminRoutes'))}
      </Route>
    </Route>
  </>
);

class RouteErrorBoundary extends Component {
  state = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError () { return { failed: true }; }

  static getDerivedStateFromProps ({ resetKey }, state) {
    return resetKey !== state.resetKey ? { failed: false, resetKey } : null;
  }

  render () {
    return this.state.failed
      ? (
          <Container py='md'>
            <Alert color='red' role='alert' title='Unable to load this page'>
              <Button variant='subtle' onClick={() => window.location.reload()}>Reload page</Button>
            </Alert>
          </Container>
        )
      : this.props.children;
  }
}

export default function AppRoutes () {
  const { pathname } = useLocation();
  const routes = useRoutes(appRoutes);
  return (
    <RouteErrorBoundary resetKey={pathname}>
      <Suspense fallback={<PageLoader label='Loading page' />}>{routes}</Suspense>
    </RouteErrorBoundary>
  );
}
