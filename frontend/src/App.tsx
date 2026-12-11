import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuthStore } from './stores/auth';
import { refreshAccessToken } from './services/api';
import { authApi } from './services/endpoints';
import { Layout } from './components/Layout';
import { PageLoader } from './components/ui';
import { LoginPage } from './pages/auth/LoginPage';
import { HomePage } from './pages/HomePage';

// Route-level code splitting: each page group is its own chunk.
const named = <T extends Record<string, unknown>>(load: () => Promise<T>, name: keyof T) =>
  lazy(() => load().then((m) => ({ default: m[name] as React.ComponentType })));

const RegisterPage = named(() => import('./pages/auth/AccountPages'), 'RegisterPage');
const OnboardingPage = named(() => import('./pages/auth/AccountPages'), 'OnboardingPage');
const ForgotPasswordPage = named(() => import('./pages/auth/AccountPages'), 'ForgotPasswordPage');
const ResetPasswordPage = named(() => import('./pages/auth/AccountPages'), 'ResetPasswordPage');
const VerifyEmailPage = named(() => import('./pages/auth/AccountPages'), 'VerifyEmailPage');
const AcceptInvitePage = named(() => import('./pages/auth/AccountPages'), 'AcceptInvitePage');
const DashboardPage = named(() => import('./pages/DashboardPage'), 'DashboardPage');
const IncidentsPage = named(() => import('./pages/IncidentsPage'), 'IncidentsPage');
const IncidentDetailPage = named(() => import('./pages/IncidentDetailPage'), 'IncidentDetailPage');
const ServicesPage = named(() => import('./pages/CatalogPages'), 'ServicesPage');
const TeamsPage = named(() => import('./pages/CatalogPages'), 'TeamsPage');
const MembersPage = named(() => import('./pages/AdminPages'), 'MembersPage');
const AuditLogPage = named(() => import('./pages/AdminPages'), 'AuditLogPage');
const WebhooksPage = named(() => import('./pages/AdminPages'), 'WebhooksPage');
const ApiKeysPage = named(() => import('./pages/AdminPages'), 'ApiKeysPage');
const SettingsPage = named(() => import('./pages/AdminPages'), 'SettingsPage');

/** Restores the session on page load using the httpOnly refresh cookie. */
function useBootstrapSession() {
  useEffect(() => {
    const store = useAuthStore.getState();
    if (store.status !== 'loading') return;
    (async () => {
      const token = await refreshAccessToken();
      if (!token) return store.clear();
      try {
        const me = await authApi.me();
        store.setSession(me.user, me.workspaces);
      } catch {
        store.clear();
      }
    })();
  }, []);
}

function RequireAuth({ children, workspace = true }: { children: ReactNode; workspace?: boolean }) {
  const { status, workspaces } = useAuthStore();
  const location = useLocation();
  if (status === 'loading') return <PageLoader />;
  if (status === 'anonymous') {
    return (
      <Navigate
        to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}
        replace
      />
    );
  }
  if (workspace && workspaces.length === 0) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const status = useAuthStore((s) => s.status);
  if (status === 'loading') return <PageLoader />;
  if (status === 'authenticated') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

export function App() {
  useBootstrapSession();
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route
          path="/login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />
        <Route
          path="/register"
          element={
            <GuestOnly>
              <RegisterPage />
            </GuestOnly>
          }
        />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/accept-invite" element={<AcceptInvitePage />} />
        <Route
          path="/onboarding"
          element={
            <RequireAuth workspace={false}>
              <OnboardingPage />
            </RequireAuth>
          }
        />
        <Route
          element={
            <RequireAuth>
              <Layout />
            </RequireAuth>
          }
        >
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/incidents" element={<IncidentsPage />} />
          <Route path="/incidents/:id" element={<IncidentDetailPage />} />
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/members" element={<MembersPage />} />
          <Route path="/audit-logs" element={<AuditLogPage />} />
          <Route path="/webhooks" element={<WebhooksPage />} />
          <Route path="/api-keys" element={<ApiKeysPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Suspense>
  );
}
