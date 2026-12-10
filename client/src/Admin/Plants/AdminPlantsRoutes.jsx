import { Routes, Route } from 'react-router';

import AdminPlantsList from './AdminPlantsList';
import AdminPlantDetail from './AdminPlantDetail';

function AdminPlantsRoutes () {
  return (
    <Routes>
      <Route path='' element={<AdminPlantsList />} />
      <Route path=':id' element={<AdminPlantDetail />} />
    </Routes>
  );
}

export default AdminPlantsRoutes;
