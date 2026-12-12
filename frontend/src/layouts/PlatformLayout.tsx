import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Building2, ChevronsLeft, ChevronsRight, CreditCard, LayoutDashboard, LogOut, Menu, Moon, ScrollText, Settings, ShieldCheck, Sun, UserRound, X } from 'lucide-react';
import { Link, Navigate, Outlet, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { Badge, Initials } from '@/components/ui/primitives';
import { authApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { useUi } from '@/stores/ui';

const sections = [
  { key: 'overview', label: 'Platform overview', icon: LayoutDashboard },
  { key: 'tenants', label: 'Organisations & tenant data', icon: Building2 },
  { key: 'plans', label: 'Plans & pricing', icon: CreditCard },
  { key: 'activity', label: 'Platform activity & jobs', icon: ScrollText },
  { key: 'settings', label: 'Platform settings & email', icon: Settings },
];

function PlatformBrand({ collapsed }: { collapsed?: boolean }) {
  return (
    <Link to="/super-admin" className="flex items-center gap-2.5 px-1 min-w-0" aria-label="Platform overview">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-700 text-white shadow-sm dark:bg-brand-500"><ShieldCheck className="h-4 w-4" /></div>
      {!collapsed && <div className="leading-tight min-w-0"><div className="text-[14.5px] font-semibold tracking-tight text-ink truncate">Platform Control</div><div className="text-[11px] text-muted">Super admin · all organisations</div></div>}
    </Link>
  );
}

function PlatformNav({ current, collapsed, onNavigate }: { current: string; collapsed?: boolean; onNavigate?: () => void }) {
  return (
    <nav aria-label="Platform navigation" className="flex-1 overflow-y-auto px-3 py-2">
      {!collapsed ? <p className="eyebrow px-2.5 pt-3 pb-1.5">Platform management</p> : <div className="mx-2.5 my-2 h-px bg-line" aria-hidden />}
      {sections.map((item) => {
        const active = current === item.key;
        return (
          <Link key={item.key} to={`/super-admin?tab=${item.key}`} onClick={onNavigate} aria-current={active ? 'page' : undefined} title={collapsed ? item.label : undefined}
            className={clsx('group relative flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13.5px] font-medium transition-colors',
              active ? 'bg-brand-50 text-brand-800 dark:bg-brand-900/40 dark:text-brand-100' : 'text-muted hover:bg-surface-2 hover:text-ink', collapsed && 'justify-center')}>
            {active && <motion.span layoutId="platform-nav-active" className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-brand-600 dark:bg-brand-300" />}
            <item.icon className={clsx('h-[17px] w-[17px] shrink-0', active ? 'text-brand-700 dark:text-brand-200' : 'text-muted group-hover:text-ink')} aria-hidden />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

/** Platform administrators never inherit the organisation banking navigation. */
export function PlatformLayout() {
  const user = useAuth((s) => s.user);
  const clear = useAuth((s) => s.clear);
  const { sidebarCollapsed, setSidebarCollapsed, theme, toggleTheme } = useUi();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const cache = useQueryClient();
  useEffect(() => { setOpen(false); setMenu(false); }, [location.pathname, location.search]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);
  if (!user?.is_platform_admin) return <Navigate to="/" replace />;
  const current = location.pathname.endsWith('/profile') ? 'profile' : params.get('tab') ?? 'tenants';
  const title = current === 'profile' ? 'My profile' : sections.find((s) => s.key === current)?.label ?? 'Platform';
  async function logout() {
    try { await authApi.logout(); } catch { /* Clear the local session even if it has expired. */ }
    clear(); cache.clear(); navigate('/login', { replace: true });
  }
  return <div className="min-h-screen flex">
    <a href="#platform-main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded focus:bg-surface focus:px-3 focus:py-2">Skip to platform content</a>
    <aside className={clsx('hidden lg:flex fixed inset-y-0 left-0 z-30 flex-col border-r border-line bg-surface transition-[width] duration-200', sidebarCollapsed ? 'w-[68px]' : 'w-[248px]')}>
      <div className={clsx('flex h-14 items-center border-b border-line px-3.5', sidebarCollapsed && 'justify-center px-2')}><PlatformBrand collapsed={sidebarCollapsed} /></div>
      <PlatformNav current={current} collapsed={sidebarCollapsed} />
      <div className="border-t border-line p-2.5">
        <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)} className="flex w-full items-center justify-center gap-2 rounded-lg px-2 py-2 text-[13px] text-muted hover:bg-surface-2 hover:text-ink"
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {sidebarCollapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" />Collapse</>}
        </button>
      </div>
    </aside>
    <AnimatePresence>
      {open && <div className="lg:hidden fixed inset-0 z-40">
        <motion.button aria-label="Close platform navigation overlay" onClick={() => setOpen(false)} className="absolute inset-0 bg-slate-950/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
        <motion.aside className="absolute inset-y-0 left-0 w-[min(18rem,85vw)] bg-surface border-r border-line flex flex-col" initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'spring', stiffness: 380, damping: 36 }}>
          <div className="flex h-14 items-center justify-between border-b border-line px-4"><PlatformBrand />
            <button aria-label="Close platform navigation" onClick={() => setOpen(false)} className="p-2 text-muted hover:text-ink"><X className="h-5 w-5" /></button></div>
          <PlatformNav current={current} onNavigate={() => setOpen(false)} />
        </motion.aside>
      </div>}
    </AnimatePresence>
    <div className={clsx('flex-1 min-w-0 flex flex-col transition-[padding] duration-200', sidebarCollapsed ? 'lg:pl-[68px]' : 'lg:pl-[248px]')}>
      <header className="sticky top-0 z-20 h-14 border-b border-line bg-surface/85 backdrop-blur supports-[backdrop-filter]:bg-surface/70">
        <div className="flex h-full items-center gap-2 px-3 sm:px-5">
          <button onClick={() => setOpen(true)} aria-label="Open platform navigation" className="lg:hidden -ml-1 p-2 text-muted hover:text-ink"><Menu className="h-5 w-5" /></button>
          <div className="lg:hidden"><PlatformBrand collapsed /></div>
          <div className="hidden lg:flex items-center gap-2 min-w-0"><span className="text-[13px] font-medium text-ink truncate">{title}</span><Badge tone="brand">Super Admin</Badge><span className="hidden xl:inline text-[12.5px] text-muted">Platform-wide access</span></div>
          <div className="flex-1" />
          <button onClick={toggleTheme} className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink" aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>
            {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          </button>
          <div className="relative ml-1" ref={menuRef}>
            <button onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu} aria-label="Account menu" className="flex items-center gap-2.5 rounded-lg py-1 pl-1 pr-2 hover:bg-surface-2">
              <Initials name={user.full_name} size="sm" className="rounded-full" />
              <span className="hidden sm:block text-left leading-tight"><span className="block text-[13px] font-medium text-ink max-w-[160px] truncate">{user.full_name}</span><span className="block text-[11px] text-muted max-w-[210px] truncate">{user.email}</span></span>
            </button>
            <AnimatePresence>
              {menu && <motion.div role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} className="absolute right-0 mt-2 w-64 card shadow-pop p-1.5 z-50">
                <div className="px-3 py-2 border-b border-line mb-1"><p className="text-sm font-medium text-ink truncate">{user.full_name}</p><p className="text-[12px] text-muted truncate break-all" title={user.email}>{user.email}</p></div>
                <Link role="menuitem" to="/super-admin/profile" className="menu-item"><UserRound className="h-4 w-4 text-muted" />My profile &amp; password</Link>
                <button role="menuitem" onClick={toggleTheme} className="menu-item">{theme === 'dark' ? <Sun className="h-4 w-4 text-muted" /> : <Moon className="h-4 w-4 text-muted" />}{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
                <div className="my-1 h-px bg-line" role="separator" />
                <button role="menuitem" onClick={() => void logout()} className="menu-item"><LogOut className="h-4 w-4 text-muted" />Sign out</button>
              </motion.div>}
            </AnimatePresence>
          </div>
        </div>
      </header>
      <main id="platform-main" className="flex-1 px-4 sm:px-6 lg:px-8 py-5 lg:py-7 max-w-content w-full mx-auto">
        <motion.div key={location.pathname + location.search} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }}><Outlet /></motion.div>
      </main>
    </div>
  </div>;
}
