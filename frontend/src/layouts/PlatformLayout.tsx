import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, CreditCard, LayoutDashboard, LogOut, Menu, ScrollText, Settings, ShieldCheck, UserRound, X } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { authApi } from '@/services/api';
import { useAuth } from '@/stores/auth';

const sections = [
  { key: 'overview', label: 'Platform overview', icon: LayoutDashboard },
  { key: 'tenants', label: 'Organisations & tenant data', icon: Building2 },
  { key: 'plans', label: 'Plans & pricing', icon: CreditCard },
  { key: 'activity', label: 'Platform activity & jobs', icon: ScrollText },
  { key: 'settings', label: 'Platform settings & email', icon: Settings },
];

/** Platform administrators never inherit the organisation banking navigation. */
export function PlatformLayout() {
  const user = useAuth((s) => s.user);
  const clear = useAuth((s) => s.clear);
  const [open, setOpen] = useState(false);
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const cache = useQueryClient();
  if (!user?.is_platform_admin) return <Navigate to="/" replace />;
  const current = location.pathname.endsWith('/profile') ? 'profile' : params.get('tab') ?? 'tenants';
  async function logout() {
    try { await authApi.logout(); } catch { /* Clear the local session even if it has expired. */ }
    clear(); cache.clear(); navigate('/login', { replace: true });
  }
  return <div className="min-h-screen bg-surface-2">
    <a href="#platform-main" className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:bg-surface focus:p-3">Skip to platform content</a>
    {open && <button aria-label="Close platform navigation overlay" onClick={() => setOpen(false)} className="fixed inset-0 bg-slate-950/50 z-30 lg:hidden" />}
    <aside className={clsx('fixed inset-y-0 left-0 z-40 w-72 bg-slate-950 text-slate-200 flex flex-col transition-transform lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
      <div className="p-6 border-b border-white/10 flex items-start gap-3"><div className="rounded-xl bg-sky-400/15 p-2.5"><ShieldCheck className="h-6 w-6 text-sky-300" /></div>
        <div><p className="font-semibold text-white">Platform Control</p><p className="text-xs mt-1 text-slate-400">SUPER ADMIN · ALL ORGANISATIONS</p></div>
        <button className="lg:hidden ml-auto" aria-label="Close platform navigation" onClick={() => setOpen(false)}><X className="h-5 w-5" /></button>
      </div>
      <nav aria-label="Platform navigation" className="flex-1 space-y-2 overflow-y-auto p-4">
        <p className="px-3 py-2 text-[10px] tracking-widest text-slate-500 font-semibold">PLATFORM MANAGEMENT</p>
        {sections.map((item) => <Link key={item.key} to={`/super-admin?tab=${item.key}`} onClick={() => setOpen(false)}
          aria-current={current === item.key ? 'page' : undefined}
          className={clsx('flex items-center gap-3 rounded-xl p-3 text-sm transition-colors', current === item.key ? 'bg-sky-400/15 text-sky-200' : 'hover:bg-white/5')}>
          <item.icon className="h-5 w-5 shrink-0" /><span>{item.label}</span>
        </Link>)}
      </nav>
      <div className="p-4 border-t border-white/10 space-y-2"><p className="px-3 text-xs text-slate-400 break-all">{user.email}</p>
        <Link to="/super-admin/profile" onClick={() => setOpen(false)} className="flex items-center gap-3 rounded-lg p-3 text-sm hover:bg-white/5"><UserRound className="h-4 w-4" />My profile & password</Link>
        <button onClick={() => void logout()} className="w-full flex items-center gap-3 rounded-lg p-3 text-sm hover:bg-white/5"><LogOut className="h-4 w-4" />Sign out</button>
      </div>
    </aside>
    <div className="lg:pl-72 min-w-0"><header className="h-16 border-b border-line bg-surface flex items-center gap-3 px-4 sm:px-8">
      <button onClick={() => setOpen(true)} aria-label="Open platform navigation" className="lg:hidden p-2"><Menu className="h-5 w-5" /></button>
      <span className="rounded-full bg-sky-100 text-sky-900 px-3 py-1 text-xs font-semibold">Super Admin</span>
      <span className="hidden sm:block text-sm text-muted">Platform-wide access</span><span className="ml-auto text-sm font-medium truncate">{user.full_name}</span>
    </header><main id="platform-main" className="mx-auto max-w-[1700px] p-4 sm:p-8"><Outlet /></main></div>
  </div>;
}
