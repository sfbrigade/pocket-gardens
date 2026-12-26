import { Route, Routes } from 'react-router';

import AdminVisitorReportsList from './AdminVisitorReportsList';

export default function AdminVisitorReportsRoutes () {
  return (
    <Routes>
      <Route index element={<AdminVisitorReportsList />} />
    </Routes>
  );
}
