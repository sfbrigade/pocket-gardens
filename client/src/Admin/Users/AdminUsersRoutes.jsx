import { Routes, Route } from 'react-router';

import AdminUsersList from './AdminUsersList';
import UserForm from '../../Users/UserForm';

function AdminUsersRoutes () {
  return (
    <Routes>
      <Route path=':userId' element={<UserForm />} />
      <Route index element={<AdminUsersList />} />
    </Routes>
  );
}

export default AdminUsersRoutes;
