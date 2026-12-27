import { Suspense, lazy } from 'react';
import { createRoutesFromElements, Navigate, Route, useRoutes } from 'react-router';
import { Container, Loader } from '@mantine/core';
import { useMounted } from '@mantine/hooks';

import { RequireAdmin, RequireAuth, RequireGuest } from './RouteGuards';
import Home from './Home';
import PlotForm from './Plots/PlotForm';
import PlotEditForm from './Plots/PlotEditForm';
import PlotPlantsEditForm from 'src/Plots/PlotPlantsEditForm';
import PlotSign from './Plots/PlotSign';
import PlotPlantDetail from 'src/Plots/PlotPlantDetail';
import MaintenanceForm from './Maintenance/MaintenanceForm';
import VisitorReportForm from 'src/VisitorReports/VisitorReportForm';
import Login from './Login';
import EmailLink from './EmailLink';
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

export const appRoutes = createRoutesFromElements(
  <>
    <Route path='/' element={<Home />} />
    <Route path='/plots/new' element={<PlotForm />} />
    <Route path='/plots/:plotId' element={<Home />} />
    <Route path='/plots/:plotId/edit' element={<PlotEditForm />} />
    <Route path='/plots/:plotId/sign' element={<PlotSign />} />
    <Route path='/plots/:plotId/report' element={<VisitorReportForm />} />
    <Route path='/plots/:plotId/updates/new' element={<MaintenanceForm />} />
    <Route path='/plots/:plotId/updates/:recordId/edit' element={<MaintenanceForm />} />
    <Route path='/plots/:plotId/plants/edit' element={<PlotPlantsEditForm />} />
    <Route path='/plots/:plotId/plants/:plantId' element={<PlotPlantDetail />} />
    <Route path='/plots/*' element={<Home unavailableLink />} />
    <Route element={<RequireGuest />}>
      <Route path='/login' element={<Login />} />
      <Route path='/register' element={<Register />} />
    </Route>
    <Route path='/auth/magic-link' element={<EmailLink />} />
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

export default function AppRoutes () {
  return useRoutes(appRoutes);
}
