import { Routes, Route } from 'react-router';

import AdminPeopleList from './AdminPeopleList';
import AdminPersonDetail from './AdminPersonDetail';
import AdminPersonForm from './AdminPersonForm';

function AdminPeopleRoutes () {
  return (
    <Routes>
      <Route path='' element={<AdminPeopleList />} />
      <Route path='new' element={<AdminPersonForm />} />
      <Route path=':id' element={<AdminPersonDetail />} />
    </Routes>
  );
}

export default AdminPeopleRoutes;
