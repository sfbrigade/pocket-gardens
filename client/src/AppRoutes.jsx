import { Suspense, lazy } from 'react';
import { createRoutesFromElements, Navigate, Route, useRoutes } from 'react-router';
import { Container, Loader } from '@mantine/core';

import { RequireAdmin, RequireAuth, RequireGuest } from './RouteGuards';
import Home from './Home';
import Login from './Login';
import Register from './Register';
import EmailLink from './EmailLink';

function lazyRoute (loader) {
  let Page = lazy(async () => {
    const [page] = await Promise.all([loader(), import('src/mantine-secondary-styles')]);
    return page;
  });
  return {
    Component: () => <Page />,
    handle: {
      async preload () {
        Page = (await loader()).default;
      },
    },
  };
}

const plotForm = lazyRoute(() => import('src/Plots/PlotForm'));
const plotEditForm = lazyRoute(() => import('src/Plots/PlotEditForm'));
const plotPlantsEditForm = lazyRoute(() => import('src/Plots/PlotPlantsEditForm'));
const plotSign = lazyRoute(() => import('src/Plots/PlotSign'));
const plotPlantDetail = lazyRoute(() => import('src/Plots/PlotPlantDetail'));
const maintenanceForm = lazyRoute(() => import('src/Maintenance/MaintenanceForm'));
const visitorReportForm = lazyRoute(() => import('src/VisitorReports/VisitorReportForm'));
const userForm = lazyRoute(() => import('src/Users/UserForm'));
const adminRoutes = lazyRoute(() => import('src/Admin/AdminRoutes'));

function indexRedirect (to) {
  return <Route index handle={{ redirectTo: to }} element={<Navigate to={to} replace />} />;
}

export const appRoutes = createRoutesFromElements(
  <>
    <Route path='/' element={<Home />} />
    <Route path='/plots/new' {...plotForm} />
    <Route path='/plots/:plotId' element={<Home />} />
    <Route path='/plots/:plotId/edit' {...plotEditForm} />
    <Route path='/plots/:plotId/sign' {...plotSign} />
    <Route path='/plots/:plotId/report' {...visitorReportForm} />
    <Route path='/plots/:plotId/updates/new' {...maintenanceForm} />
    <Route path='/plots/:plotId/updates/:recordId/edit' {...maintenanceForm} />
    <Route path='/plots/:plotId/plants/edit' {...plotPlantsEditForm} />
    <Route path='/plots/:plotId/plants/:plantId' {...plotPlantDetail} />
    <Route path='/plots/*' element={<Home unavailableLink />} />
    <Route element={<RequireGuest />}>
      <Route path='/login' element={<Login />} />
      <Route path='/register' element={<Register />} />
    </Route>
    <Route path='/auth/magic-link' element={<EmailLink />} />
    <Route element={<RequireAuth />} handle={{ auth: 'user' }}>
      <Route path='/account'>
        <Route index {...userForm} />
        <Route path='*' element={null} />
      </Route>
      <Route path='/admin' element={<RequireAdmin />} handle={{ auth: 'admin' }}>
        {indexRedirect('/admin/users')}
        <Route path='*' {...adminRoutes} />
      </Route>
    </Route>
  </>
);

export default function AppRoutes () {
  const routes = useRoutes(appRoutes);
  return <Suspense fallback={<Container ta='center'><Loader /></Container>}>{routes}</Suspense>;
}
