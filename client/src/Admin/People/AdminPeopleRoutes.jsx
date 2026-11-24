import { Routes, Route } from 'react-router';

import AdminPeopleList from './AdminPeopleList';
import AdminPersonDetail from './AdminPersonDetail';
import AdminPersonForm from './AdminPersonForm';
import AdminPersonEditForm from './AdminPersonEditForm';

function AdminPeopleRoutes () {
  return (
    <Routes>
      <Route index element={<AdminPeopleList />} />
      <Route path='new' element={<AdminPersonForm />} />
      <Route path=':id' element={<AdminPersonDetail />} />
      <Route path=':id/edit' element={<AdminPersonEditForm />} />
    </Routes>
  );
}

export default AdminPeopleRoutes;
