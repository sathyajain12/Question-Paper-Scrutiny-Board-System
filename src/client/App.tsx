/**
 * Role-gated routing (docs/ARCHITECTURE.md §10).
 *
 * The old portal's tab bar becomes real routes, so the back button and deep
 * links work. Admins land on /admin; HoDs land on /constitution.
 */
import { Navigate, Route, Routes } from 'react-router';
import { AppLayout } from './components/AppLayout';
import { RequireRole } from './components/RequireRole';
import { LoadingState } from './components/ui/states';
import { useSession } from './lib/hooks';
import ConstitutionPage from './routes/constitution';
import FileCheckerPage from './routes/file-checker';
import AdminPage from './routes/admin';
import FacultyOverridesPage from './routes/faculty';
import SupportDeskPage from './routes/support';
import AccessPage from './routes/access';
import OverduePage from './routes/overdue';
import DesharedPage from './routes/deshared';
import SchedulePage from './routes/schedule';
import BlueprintsPage from './routes/blueprints';
import SessionsPage from './routes/sessions';
import OutboxPage from './routes/outbox';

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomeRedirect />} />

        <Route
          path="constitution"
          element={
            // Admin is here to observe, not to act — the page renders
            // read-only for them, and the server still refuses the HoD's
            // mutations regardless of what the client shows.
            <RequireRole roles={['hod', 'viewer', 'admin']}>
              <ConstitutionPage />
            </RequireRole>
          }
        />

        <Route path="checker" element={<FileCheckerPage />} />

        <Route
          path="admin"
          element={
            <RequireRole roles={['admin']}>
              <AdminPage />
            </RequireRole>
          }
        />

        <Route
          path="faculty"
          element={
            <RequireRole roles={['admin']}>
              <FacultyOverridesPage />
            </RequireRole>
          }
        />

        <Route
          path="support"
          element={
            <RequireRole roles={['admin']}>
              <SupportDeskPage />
            </RequireRole>
          }
        />

        <Route
          path="blueprints"
          element={
            <RequireRole roles={['admin', 'hod']}>
              <BlueprintsPage />
            </RequireRole>
          }
        />

        <Route
          path="overdue"
          element={
            <RequireRole roles={['admin']}>
              <OverduePage />
            </RequireRole>
          }
        />

        <Route
          path="schedule"
          element={
            <RequireRole roles={['admin']}>
              <SchedulePage />
            </RequireRole>
          }
        />

        <Route
          path="deshared"
          element={
            <RequireRole roles={['admin']}>
              <DesharedPage />
            </RequireRole>
          }
        />

        {/* Campuses is switched off for now — see the NAV note in AppLayout.
            /campuses falls through to the catch-all and lands on home. */}

        <Route
          path="access"
          element={
            <RequireRole roles={['admin']}>
              <AccessPage />
            </RequireRole>
          }
        />

        <Route
          path="sessions"
          element={
            <RequireRole roles={['admin']}>
              <SessionsPage />
            </RequireRole>
          }
        />

        {/* Test portals only: the server reports the outbox disabled elsewhere. */}
        <Route
          path="outbox"
          element={
            <RequireRole roles={['admin', 'hod']}>
              <OutboxPage />
            </RequireRole>
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/** Replaces the old switchTab() default-landing behaviour. */
function HomeRedirect() {
  const { data: user, isPending } = useSession();

  if (isPending) return <LoadingState label="Checking access…" />;
  // AppLayout renders the sign-in screen around this outlet, so an
  // unauthenticated visitor needs nothing here.
  if (!user) return null;

  return <Navigate to={user.role === 'admin' ? '/admin' : '/constitution'} replace />;
}
