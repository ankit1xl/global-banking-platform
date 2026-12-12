import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, Bell, ChevronsLeft, ChevronsRight, CircleHelp, LogOut, Menu, Moon, Search, Settings, Sun, UserRound, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { NAV_GROUPS, NAV_ITEMS, breadcrumbsFor, isNavActive, type NavItem } from '@/app/routes';
import { Breadcrumbs } from '@/components/ui/layout';
import { Initials } from '@/components/ui/primitives';
import { accountsApi, authApi, notificationsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { useUi } from '@/stores/ui';

/** Kept for existing imports; the grouped model lives in app/routes.ts. */
export const NAV = NAV_ITEMS;

function Brand({ collapsed }: { collapsed?: boolean }) {
  const { data } = useQuery({ queryKey: ['public-brand'], queryFn: authApi.setupStatus, enabled: false });
  return (
    <Link to="/" className="flex items-center gap-2.5 px-1 min-w-0" aria-label="Go to dashboard">
      <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-700 text-white shadow-sm dark:bg-brand-500">
        <Activity className="h-4 w-4" />
      </div>
      {!collapsed && (
        <div className="leading-tight min-w-0">
          <div className="text-[14.5px] font-semibold tracking-tight text-ink truncate">{data?.brand_name ?? 'Meridian'}</div>
          <div className="text-[11px] text-muted">Global Banking Platform</div>
        </div>
      )}
    </Link>
  );
}

function NavItems({ collapsed, onNavigate, unread }: { collapsed?: boolean; onNavigate?: () => void; unread: number }) {
  const can = useAuth((s) => s.can);
  const location = useLocation();
  return (
    <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Main navigation">
      {NAV_GROUPS.map((group) => {
        const items = group.items.filter((n) => can(n.perm));
        if (!items.length) return null;
        return (
          <section key={group.label} className="mb-2">
            {!collapsed ? <p className="eyebrow px-2.5 pt-3 pb-1.5">{group.label}</p> : <div className="mx-2.5 my-2 h-px bg-line" aria-hidden />}
            {items.map((n) => {
              const active = isNavActive(n, location.pathname, location.search);
              return (
                <NavLink key={n.to} to={n.to} onClick={onNavigate} title={collapsed ? n.label : undefined} aria-current={active ? 'page' : undefined}
                  className={clsx('group relative flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13.5px] font-medium transition-colors',
                    active ? 'bg-brand-50 text-brand-800 dark:bg-brand-900/40 dark:text-brand-100' : 'text-muted hover:bg-surface-2 hover:text-ink',
                    collapsed && 'justify-center')}>
                  {active && <motion.span layoutId="nav-active" className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-brand-600 dark:bg-brand-300" />}
                  <n.icon className={clsx('h-[17px] w-[17px] shrink-0', active ? 'text-brand-700 dark:text-brand-200' : 'text-muted group-hover:text-ink')} aria-hidden />
                  {!collapsed && <span className="truncate">{n.label}</span>}
                  {n.to === '/notifications' && unread > 0 && (
                    <span className={clsx('rounded-full bg-brand-600 text-white text-[10.5px] font-semibold num px-1.5 min-w-[18px] text-center dark:bg-brand-400',
                      collapsed ? 'absolute top-1 right-1' : 'ml-auto')}>{unread > 99 ? '99+' : unread}</span>
                  )}
                </NavLink>
              );
            })}
          </section>
        );
      })}
    </nav>
  );
}

/** Global search: jumps to pages and bank accounts. Opens with ⌘K / Ctrl+K. */
function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const input = useRef<HTMLInputElement>(null);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(), enabled: open && can('accounts:read'), staleTime: 60_000 });
  useEffect(() => { if (open) { setQ(''); setCursor(0); window.setTimeout(() => input.current?.focus(), 20); } }, [open]);
  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const pages = NAV_ITEMS.filter((n) => can(n.perm) && (!needle || `${n.label} ${n.keywords ?? ''}`.toLowerCase().includes(needle)))
      .slice(0, needle ? 8 : 6).map((n) => ({ kind: 'Page', label: n.label, hint: n.to, to: n.to, icon: n.icon }));
    const accts = needle ? (accounts.data ?? []).filter((a) => `${a.nickname} ${a.institution.name} ${a.account_number_masked}`.toLowerCase().includes(needle))
      .slice(0, 6).map((a) => ({ kind: 'Account', label: a.nickname, hint: `${a.institution.name} · ${a.account_number_masked} · ${a.currency}`, to: `/accounts/${a.id}`, icon: undefined as NavItem['icon'] | undefined })) : [];
    return [...pages, ...accts];
  }, [q, accounts.data, can]);
  useEffect(() => { setCursor(0); }, [results.length]);
  if (!open) return null;
  const go = (to: string) => { onClose(); navigate(to); };
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Global search">
      <div className="absolute inset-0 bg-slate-950/45 backdrop-blur-[2px]" onClick={onClose} />
      <motion.div initial={{ opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="relative w-full max-w-xl card shadow-pop overflow-hidden">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Search className="h-4 w-4 text-muted" aria-hidden />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search pages and bank accounts…" aria-label="Search pages and bank accounts"
            className="h-12 flex-1 bg-transparent text-sm text-ink placeholder:text-muted/70 focus:outline-none"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(results.length - 1, c + 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
              if (e.key === 'Enter' && results[cursor]) go(results[cursor].to);
              if (e.key === 'Escape') onClose();
            }} />
          <kbd className="kbd">Esc</kbd>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-1.5" role="listbox">
          {results.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">No matches.</li>}
          {results.map((r, i) => (
            <li key={`${r.kind}-${r.to}`} role="option" aria-selected={i === cursor}>
              <button type="button" onMouseEnter={() => setCursor(i)} onClick={() => go(r.to)}
                className={clsx('menu-item', i === cursor && 'bg-surface-2')}>
                {r.icon ? <r.icon className="h-4 w-4 text-muted" /> : <Initials name={r.label} size="sm" />}
                <span className="min-w-0 flex-1"><span className="block truncate">{r.label}</span><span className="block truncate text-[11.5px] text-muted">{r.hint}</span></span>
                <span className="text-[11px] text-muted">{r.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      </motion.div>
    </div>
  );
}

export function AppLayout() {
  const { sidebarCollapsed, setSidebarCollapsed, mobileNavOpen, setMobileNav, theme, toggleTheme } = useUi();
  const user = useAuth((s) => s.user);
  const clear = useAuth((s) => s.clear);
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { data: unread } = useQuery({ queryKey: ['notifications', 'unread'], queryFn: notificationsApi.unread, refetchInterval: 30_000 });

  useEffect(() => { setMobileNav(false); setMenu(false); }, [location.pathname, location.search, setMobileNav]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); } };
    const onDown = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener('keydown', onKey); document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, []);

  const signOut = async () => {
    try { await authApi.logout(); } catch { /* session may already be gone */ }
    clear();
    qc.clear();
    navigate('/login', { replace: true });
  };

  const count = unread?.unread ?? 0;
  const crumbs = breadcrumbsFor(location.pathname, location.search);
  const current = crumbs[crumbs.length - 1]?.label;

  return (
    <div className="min-h-screen flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded focus:bg-surface focus:px-3 focus:py-2">Skip to content</a>
      {/* Desktop sidebar */}
      <aside className={clsx('hidden lg:flex fixed inset-y-0 left-0 z-30 flex-col border-r border-line bg-surface transition-[width] duration-200',
        sidebarCollapsed ? 'w-[68px]' : 'w-[248px]')}>
        <div className={clsx('flex h-14 items-center border-b border-line px-3.5', sidebarCollapsed && 'justify-center px-2')}>
          <Brand collapsed={sidebarCollapsed} />
        </div>
        <NavItems collapsed={sidebarCollapsed} unread={count} />
        <div className="border-t border-line p-2.5">
          <button onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className="flex w-full items-center justify-center gap-2 rounded-lg px-2 py-2 text-[13px] text-muted hover:bg-surface-2 hover:text-ink"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            {sidebarCollapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" />Collapse</>}
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobileNavOpen && (
          <div className="lg:hidden fixed inset-0 z-40">
            <motion.div className="absolute inset-0 bg-slate-950/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              exit={{ opacity: 0 }} onClick={() => setMobileNav(false)} />
            <motion.aside className="absolute inset-y-0 left-0 w-[min(18rem,85vw)] bg-surface border-r border-line flex flex-col"
              initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'spring', stiffness: 380, damping: 36 }}>
              <div className="flex h-14 items-center justify-between border-b border-line px-4">
                <Brand />
                <button onClick={() => setMobileNav(false)} aria-label="Close navigation" className="p-2 text-muted hover:text-ink"><X className="h-5 w-5" /></button>
              </div>
              <NavItems unread={count} onNavigate={() => setMobileNav(false)} />
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className={clsx('flex-1 min-w-0 flex flex-col transition-[padding] duration-200', sidebarCollapsed ? 'lg:pl-[68px]' : 'lg:pl-[248px]')}>
        <header className="sticky top-0 z-20 h-14 border-b border-line bg-surface/85 backdrop-blur supports-[backdrop-filter]:bg-surface/70">
          <div className="flex h-full items-center gap-2 px-3 sm:px-5">
            <button className="lg:hidden -ml-1 p-2 text-muted hover:text-ink" onClick={() => setMobileNav(true)} aria-label="Open navigation">
              <Menu className="h-5 w-5" />
            </button>
            <div className="lg:hidden"><Brand collapsed /></div>
            <div className="hidden lg:flex items-center min-w-0 gap-2">
              {crumbs.length > 1 ? <Breadcrumbs items={crumbs} /> : <span className="text-[13px] font-medium text-ink">{current ?? ''}</span>}
            </div>
            <div className="flex-1" />
            <button type="button" onClick={() => setSearch(true)}
              className="hidden md:flex h-9 w-60 items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-2.5 text-[13px] text-muted hover:border-line-strong hover:text-ink"
              aria-label="Open global search">
              <Search className="h-4 w-4" /><span className="flex-1 text-left">Search…</span><kbd className="kbd">⌘K</kbd>
            </button>
            <button type="button" onClick={() => setSearch(true)} className="md:hidden rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Open global search"><Search className="h-[18px] w-[18px]" /></button>
            <a href="/docs" target="_blank" rel="noreferrer" className="hidden sm:inline-flex rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Help and documentation" title="Help & documentation">
              <CircleHelp className="h-[18px] w-[18px]" />
            </a>
            <button onClick={toggleTheme} className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} title={theme === 'dark' ? 'Light mode' : 'Dark mode'}>
              {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            <button onClick={() => navigate('/notifications')} className="relative rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-ink"
              aria-label={`Notifications${count ? `, ${count} unread` : ''}`} title="Notifications">
              <Bell className="h-[18px] w-[18px]" />
              {count > 0 && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-brand-600 ring-2 ring-surface dark:bg-brand-400" />}
            </button>
            <div className="relative ml-1" ref={menuRef}>
              <button onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu} aria-label="Account menu"
                className="flex items-center gap-2.5 rounded-lg py-1 pl-1 pr-2 hover:bg-surface-2">
                <Initials name={user?.full_name ?? '?'} size="sm" className="rounded-full" />
                <span className="hidden sm:block text-left leading-tight">
                  <span className="block text-[13px] font-medium text-ink max-w-[160px] truncate">{user?.full_name}</span>
                  <span className="block text-[11px] text-muted max-w-[210px] truncate capitalize">{user?.role_name ?? user?.role}</span>
                </span>
              </button>
              <AnimatePresence>
                {menu && (
                  <motion.div role="menu" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
                    className="absolute right-0 mt-2 w-64 card shadow-pop p-1.5 z-50">
                    <div className="px-3 py-2 border-b border-line mb-1">
                      <p className="text-sm font-medium text-ink truncate">{user?.full_name}</p>
                      <p className="text-[12px] text-muted truncate" title={user?.email}>{user?.email}</p>
                    </div>
                    <button role="menuitem" onClick={() => navigate('/profile')} className="menu-item"><UserRound className="h-4 w-4 text-muted" />My profile &amp; password</button>
                    <button role="menuitem" onClick={() => navigate('/settings')} className="menu-item"><Settings className="h-4 w-4 text-muted" />Settings</button>
                    <button role="menuitem" onClick={toggleTheme} className="menu-item">{theme === 'dark' ? <Sun className="h-4 w-4 text-muted" /> : <Moon className="h-4 w-4 text-muted" />}{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
                    <div className="my-1 h-px bg-line" role="separator" />
                    <button role="menuitem" onClick={signOut} className="menu-item"><LogOut className="h-4 w-4 text-muted" />Sign out</button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>
        <main id="main" className="flex-1 px-4 sm:px-6 lg:px-8 py-5 lg:py-7 max-w-content w-full mx-auto">
          <motion.div key={location.pathname} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }}>
            <Outlet />
          </motion.div>
        </main>
      </div>
      <AnimatePresence>{search && <CommandPalette open={search} onClose={() => setSearch(false)} />}</AnimatePresence>
    </div>
  );
}
