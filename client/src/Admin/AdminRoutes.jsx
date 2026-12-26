import { Routes, Route } from 'react-router';

import AdminPeopleRoutes from './People/AdminPeopleRoutes';
import AdminPlantsRoutes from './Plants/AdminPlantsRoutes';
import AdminUsersRoutes from './Users/AdminUsersRoutes';
import AdminVisitorReportsRoutes from './VisitorReports/AdminVisitorReportsRoutes';

function AdminRoutes () {
  return (
    <Routes>
      <Route path='people/*' element={<AdminPeopleRoutes />} />
      <Route path='plants/*' element={<AdminPlantsRoutes />} />
      <Route path='users/*' element={<AdminUsersRoutes />} />
      <Route path='visitor-reports/*' element={<AdminVisitorReportsRoutes />} />
    </Routes>
  );
}

export default AdminRoutes;
