import { Routes, Route } from 'react-router';

import AdminCareOffersList from './CareOffers/AdminCareOffersList';
import AdminPeopleRoutes from './People/AdminPeopleRoutes';
import AdminPlantsRoutes from './Plants/AdminPlantsRoutes';
import AdminUsersRoutes from './Users/AdminUsersRoutes';
import AdminVisitorReportsList from './VisitorReports/AdminVisitorReportsList';

function AdminRoutes () {
  return (
    <Routes>
      <Route path='care-offers' element={<AdminCareOffersList />} />
      <Route path='people/*' element={<AdminPeopleRoutes />} />
      <Route path='plants/*' element={<AdminPlantsRoutes />} />
      <Route path='users/*' element={<AdminUsersRoutes />} />
      <Route path='visitor-reports' element={<AdminVisitorReportsList />} />
    </Routes>
  );
}

export default AdminRoutes;
