import { Suspense, lazy, useMemo } from 'react';
import { createRoutesFromElements, Navigate, Route, useRoutes } from 'react-router';
import { Container, Loader } from '@mantine/core';
import { useMounted } from '@mantine/hooks';

import { useStaticContext } from './StaticContext';
import { RequireAdmin, RequireAuth, RequireGuest } from './RouteGuards';
import Home from './Home';
import PlotForm from './Plots/PlotForm';
import PlotEditForm from './Plots/PlotEditForm';
import PlotSign from './Plots/PlotSign';
import MaintenanceForm from './Maintenance/MaintenanceForm';
import Login from './Login';
import EmailLink from './EmailLink';
import Invite from './Invites/Invite';
import ForgotPassword from './Passwords/ForgotPassword';
import ResetPassword from './Passwords/ResetPassword';
import Register from './Register';
import UserForm from './Users/UserForm';

const AdminRoutes = lazy(() => import('./Admin/AdminRoutes'));

function AdminPage () {
  const mounted = useMounted();
  const loading = <Container ta='center'><Loader /></Container>;
  // Defer lazy admin routes until mount so synchronous renderToString does not
  // abort the Suspense boundary and force a client re-render during hydration.
  return <Suspense fallback={loading}>{mounted ? <AdminRoutes /> : loading}</Suspense>;
}

function indexRedirect (to) {
  return <Route index handle={{ redirectTo: to }} element={<Navigate to={to} replace />} />;
}

export function createAppRoutes ({ registrationEnabled }) {
  return createRoutesFromElements(
    <>
      <Route path='/' element={<Home />} />
      <Route path='/plots/new' element={<PlotForm />} />
      <Route path='/plots/:plotId' element={<Home />} />
      <Route path='/plots/:plotId/edit' element={<PlotEditForm />} />
      <Route path='/plots/:plotId/sign' element={<PlotSign />} />
      <Route path='/plots/:plotId/updates/new' element={<MaintenanceForm />} />
      <Route path='/plots/:plotId/updates/:recordId/edit' element={<MaintenanceForm />} />
      <Route path='/plots/*' element={<Home unavailableLink />} />
      <Route element={<RequireGuest />}>
        <Route path='/login' element={<Login />} />
      </Route>
      <Route path='/auth/verify-email' element={<EmailLink key='verify-email' action='verify-email' />} />
      <Route path='/auth/magic-link' element={<EmailLink key='magic-link' action='magic-link' />} />
      <Route path='/passwords'>
        {indexRedirect('/passwords/forgot')}
        <Route path='forgot' element={<ForgotPassword />} />
        <Route path='reset' element={<ResetPassword />} />
        <Route path='reset/:token' element={<ResetPassword />} />
      </Route>
      <Route path='/invites/:inviteId' element={<Invite />} />
      {registrationEnabled && <Route path='/register' element={<Register />} />}
      <Route element={<RequireAuth />} handle={{ auth: 'user' }}>
        <Route path='/account'>
          <Route index element={<UserForm />} />
          <Route path='*' element={null} />
        </Route>
        <Route path='/admin' element={<RequireAdmin />} handle={{ auth: 'admin' }}>
          {indexRedirect('/admin/users')}
          <Route path='*' element={<AdminPage />} />
        </Route>
      </Route>
    </>
  );
}

export default function AppRoutes () {
  const registrationEnabled = useStaticContext().env?.VITE_FEATURE_REGISTRATION === 'true';
  const routes = useMemo(() => createAppRoutes({ registrationEnabled }), [registrationEnabled]);
  return useRoutes(routes);
}
