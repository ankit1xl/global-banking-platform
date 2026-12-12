import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Spinner } from '@/components/ui/primitives';
import { Toaster } from '@/components/ui/layout';
import { AppLayout } from '@/layouts/AppLayout';
import { PlatformLayout } from '@/layouts/PlatformLayout';
import { authApi } from '@/services/api';
import { ApiError, refreshSession } from '@/services/http';
import { useAuth } from '@/stores/auth';
import { PAGE_PERMISSIONS } from '@/app/routes';

const Login = lazy(() => import('@/pages/Login'));
const Register = lazy(() => import('@/pages/AccountAccess').then((m) => ({ default: m.Register })));
const ForgotPassword = lazy(() => import('@/pages/AccountAccess').then((m) => ({ default: m.ForgotPassword })));
const ResetPassword = lazy(() => import('@/pages/AccountAccess').then((m) => ({ default: m.ResetPassword })));
const VerifyEmail = lazy(() => import('@/pages/AccountAccess').then((m) => ({ default: m.VerifyEmail })));
const Profile = lazy(() => import('@/pages/Profile'));
const SuperAdmin = lazy(() => import('@/pages/SuperAdmin'));
const AcceptInvitation = lazy(() => import('@/pages/AcceptInvitation'));
const Setup = lazy(() => import('@/pages/Setup'));
const Expenses = lazy(() => import('@/pages/Expenses'));
const SharedExpenseReport = lazy(() => import('@/features/expenses/ExpenseReports').then(m=>({default:m.SharedExpenseReport})));
const ExpenseReportPage = lazy(() => import('@/features/expenses/ExpenseReports').then(m=>({default:m.ExpenseReportPage})));
const Dashboard = lazy(() => import('@/pages/Dashboard'));
const Accounts = lazy(() => import('@/pages/Accounts'));
const AccountDetail = lazy(() => import('@/pages/AccountDetail'));
const Institutions = lazy(() => import('@/pages/Institutions'));
const Automation = lazy(() => import('@/pages/Automation'));
const Statements = lazy(() => import('@/pages/Statements'));
const StatementDetail = lazy(() => import('@/pages/StatementDetail'));
const Transactions = lazy(() => import('@/pages/Transactions'));
const Balances = lazy(() => import('@/pages/Balances'));
const Reconciliation = lazy(() => import('@/pages/Reconciliation'));
const ReconciliationDetail = lazy(() => import('@/pages/ReconciliationDetail'));
const Analytics = lazy(() => import('@/pages/Analytics'));
const Reports = lazy(() => import('@/pages/Reports'));
const Notifications = lazy(() => import('@/pages/Notifications'));
const AuditLogs = lazy(() => import('@/pages/AuditLogs'));
const SettingsPage = lazy(() => import('@/pages/Settings'));
const Finzola = lazy(() => import('@/pages/Finzola'));
const NotFound = lazy(() => import('@/pages/NotFound'));
const Forbidden = lazy(() => import('@/pages/Forbidden'));

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && [401, 403, 404, 422].includes(err.status)) && count < 2,
    },
  },
});

function FullScreenLoader() {
  return <div className="min-h-screen flex items-center justify-center"><Spinner className="h-7 w-7" /></div>;
}

function useBootstrap() {
  const status = useAuth((s) => s.status);
  const clear = useAuth((s) => s.clear);
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await authApi.setupStatus();
        if (cancelled) return;
        queryClient.setQueryData(['public-brand'], s);
        setSetupRequired(s.setup_required);
        if (s.setup_required) { clear(); return; }
        if (useAuth.getState().status === 'unknown' && !(await refreshSession())) clear();
      } catch {
        if (!cancelled) { setSetupRequired(false); clear(); }
      }
    })();
    return () => { cancelled = true; };
  }, [clear]);
  return { status, setupRequired };
}

function Protected({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status);
  const location = useLocation();
  if (status === 'unknown') return <FullScreenLoader />;
  if (status !== 'authenticated') return <Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />;
  return <>{children}</>;
}

/** Route-level permission check. The sidebar already hides pages; this stops direct URL access too. */
function Guard({ path, children }: { path: string; children: ReactNode }) {
  const can = useAuth((s) => s.can);
  const perm = PAGE_PERMISSIONS[path];
  if (perm && !can(perm)) return <Forbidden permission={perm} />;
  return <>{children}</>;
}

const page = (path: string, element: ReactNode) => <Route path={path === '/' ? undefined : path.replace(/^\//, '')} index={path === '/' || undefined}
  element={<Guard path={path}>{element}</Guard>} />;

function Routed() {
  const { status, setupRequired } = useBootstrap();
  const platformAdmin = useAuth((s) => s.user?.is_platform_admin);
  if (setupRequired === null || (status === 'unknown' && !setupRequired)) return <FullScreenLoader />;
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route path="/register" element={status === 'authenticated' ? <Navigate to="/profile" replace /> : <Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/accept-invitation" element={<AcceptInvitation />} />
        {/* Public: shareable expense report links open without a login; the token controls access. */}
        <Route path="/expenses/shared" element={<SharedExpenseReport />} />
        <Route path="/setup" element={setupRequired ? <Setup /> : <Navigate to="/login" replace />} />
        <Route path="/login" element={setupRequired ? <Navigate to="/setup" replace />
          : status === 'authenticated' ? <Navigate to={platformAdmin ? '/super-admin' : '/'} replace /> : <Login />} />
        <Route element={<Protected><PlatformLayout /></Protected>}>
          <Route path="super-admin" element={<SuperAdmin />} />
          <Route path="super-admin/profile" element={<Profile />} />
        </Route>
        <Route element={setupRequired ? <Navigate to="/setup" replace /> : <Protected>{platformAdmin ? <Navigate to="/super-admin" replace /> : <AppLayout />}</Protected>}>
          {page('/', <Dashboard />)}
          <Route path="profile" element={<Profile />} />
          {page('/accounts', <Accounts />)}
          {page('/accounts/:id', <AccountDetail />)}
          {page('/institutions', <Institutions />)}
          {page('/automation', <Automation />)}
          {page('/statements', <Statements />)}
          {page('/statements/:id', <StatementDetail />)}
          {page('/expenses', <Expenses />)}
          {page('/expenses/reports', <Expenses />)}
          {page('/expenses/reports/:id', <ExpenseReportPage />)}
          {page('/transactions', <Transactions />)}
          {page('/balances', <Balances />)}
          {page('/reconciliation', <Reconciliation />)}
          {page('/reconciliation/:id', <ReconciliationDetail />)}
          {page('/integrations/finzola', <Finzola />)}
          {page('/analytics', <Analytics />)}
          {page('/reports', <Reports />)}
          {page('/notifications', <Notifications />)}
          {page('/audit-logs', <AuditLogs />)}
          {page('/settings', <SettingsPage />)}
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routed />
        <Toaster />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
