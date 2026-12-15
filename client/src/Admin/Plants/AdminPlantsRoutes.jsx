import { Routes, Route } from 'react-router';

import AdminPlantsList from './AdminPlantsList';
import AdminPlantForm from './AdminPlantForm';
import AdminPlantDetail from './AdminPlantDetail';

function AdminPlantsRoutes () {
  return (
    <Routes>
      <Route path='' element={<AdminPlantsList />} />
      <Route path='new' element={<AdminPlantForm />} />
      <Route path=':id/edit' element={<AdminPlantDetail edit />} />
      <Route path=':id' element={<AdminPlantDetail />} />
    </Routes>
  );
}

export default AdminPlantsRoutes;
