import type { LucideIcon } from 'lucide-react';
import { Activity, ArrowLeftRight, Bell, Building2, CalendarClock, FileSpreadsheet, FileText, GitCompareArrows, LayoutDashboard,
  Landmark, LineChart, PieChart, ScrollText, Settings, ShieldAlert, Sparkles, Users, Wallet, Workflow, ArrowRightLeft } from 'lucide-react';

/**
 * Single source of truth for application navigation, breadcrumbs and the command palette.
 * Sub-items deep-link to existing tab routes; nothing here changes route behaviour.
 */
export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  perm: string;
  /** Match only the exact pathname (used by Dashboard). */
  end?: boolean;
  /** Keywords for the command palette. */
  keywords?: string;
}
export interface NavGroup { label: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
  { label: 'Overview', items: [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard:read', end: true, keywords: 'home overview' },
  ] },
  { label: 'Banking', items: [
    { to: '/accounts', label: 'Accounts', icon: Wallet, perm: 'accounts:read', keywords: 'bank accounts' },
    { to: '/institutions', label: 'Banks & Connections', icon: Landmark, perm: 'accounts:read', keywords: 'institutions providers directory' },
    { to: '/transactions', label: 'Transactions', icon: ArrowLeftRight, perm: 'transactions:read' },
    { to: '/balances', label: 'Balances', icon: Building2, perm: 'accounts:read', keywords: 'exchange rates' },
    { to: '/statements', label: 'Statements', icon: FileText, perm: 'statements:read', keywords: 'pdf upload' },
    { to: '/reconciliation', label: 'Reconciliation', icon: GitCompareArrows, perm: 'reconciliation:read', keywords: 'matching exceptions' },
  ] },
  { label: 'Automation', items: [
    { to: '/automation', label: 'Automation Overview', icon: Workflow, perm: 'automation:read', end: true, keywords: 'jobs' },
    { to: '/automation?tab=schedules', label: 'Bank Schedules', icon: CalendarClock, perm: 'automation:read' },
    { to: '/automation?tab=alerts', label: 'Balance Alerts', icon: ShieldAlert, perm: 'automation:read', keywords: 'targets thresholds' },
    { to: '/automation?tab=activity', label: 'Activity', icon: Activity, perm: 'automation:read', keywords: 'recent jobs history' },
  ] },
  { label: 'Financial Management', items: [
    { to: '/expenses', label: 'Expense Management', icon: PieChart, perm: 'transactions:read', end: true, keywords: 'spending' },
    { to: '/expenses?tab=budgets', label: 'Budgets', icon: Wallet, perm: 'transactions:read' },
    { to: '/expenses?tab=comparison', label: 'Monthly Comparison', icon: LineChart, perm: 'transactions:read' },
    { to: '/reports', label: 'Reports', icon: FileSpreadsheet, perm: 'reports:read', keywords: 'export pdf excel' },
  ] },
  { label: 'Insights', items: [
    { to: '/analytics', label: 'Analytics', icon: LineChart, perm: 'dashboard:read' },
    { to: '/transactions?tab=intelligence', label: 'AI Statement Intelligence', icon: Sparkles, perm: 'transactions:read', keywords: 'ai ocr' },
    { to: '/integrations/finzola', label: 'Finzola', icon: ArrowRightLeft, perm: 'settings:read', keywords: 'integration' },
  ] },
  { label: 'Administration', items: [
    { to: '/notifications', label: 'Notifications', icon: Bell, perm: 'notifications:read' },
    { to: '/audit-logs', label: 'Audit Logs', icon: ScrollText, perm: 'audit:read' },
    { to: '/settings?tab=users', label: 'Users & Permissions', icon: Users, perm: 'users:manage', keywords: 'roles invite' },
    { to: '/settings', label: 'Settings', icon: Settings, perm: 'settings:read', end: true, keywords: 'smtp organisation security' },
  ] },
];

/** Flat list, used for breadcrumbs and search. */
export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/**
 * Permission required to open each workspace page (route path → permission). Mirrors the API: the backend enforces the
 * same permission on the data, this only keeps the UI honest. Pages absent here (profile, notifications) need a login only.
 */
export const PAGE_PERMISSIONS: Record<string, string> = {
  '/': 'dashboard:read', '/accounts': 'accounts:read', '/accounts/:id': 'accounts:read', '/institutions': 'accounts:read',
  '/transactions': 'transactions:read', '/balances': 'accounts:read', '/statements': 'statements:read', '/statements/:id': 'statements:read',
  '/reconciliation': 'reconciliation:read', '/reconciliation/:id': 'reconciliation:read', '/automation': 'automation:read',
  '/expenses': 'transactions:read', '/expenses/reports': 'transactions:read', '/expenses/reports/:id': 'transactions:read',
  '/reports': 'reports:read', '/analytics': 'dashboard:read', '/integrations/finzola': 'settings:read',
  '/notifications': 'notifications:read', '/audit-logs': 'audit:read', '/settings': 'settings:read',
};

/** Human titles for routes that are not in the sidebar (detail pages). */
const DETAIL_TITLES: { pattern: RegExp; label: string; parent: string }[] = [
  { pattern: /^\/accounts\/[^/]+$/, label: 'Account details', parent: '/accounts' },
  { pattern: /^\/statements\/[^/]+$/, label: 'Statement details', parent: '/statements' },
  { pattern: /^\/reconciliation\/[^/]+$/, label: 'Reconciliation run', parent: '/reconciliation' },
  { pattern: /^\/expenses\/reports\/[^/]+$/, label: 'Report preview', parent: '/expenses?tab=reports' },
  { pattern: /^\/expenses\/reports$/, label: 'Reports & Sharing', parent: '/expenses' },
  { pattern: /^\/profile$/, label: 'My profile', parent: '/' },
];

export interface Crumb { label: string; to?: string }

/** Breadcrumb trail for a location: Group › Page [› Detail]. */
export function breadcrumbsFor(pathname: string, search = ''): Crumb[] {
  const params = new URLSearchParams(search);
  const tab = params.get('tab');
  const full = tab ? `${pathname}?tab=${tab}` : pathname;
  for (const g of NAV_GROUPS) {
    const exact = g.items.find((i) => i.to === full) ?? g.items.find((i) => i.to === pathname);
    if (exact) {
      const base = g.items.find((i) => i.to === pathname);
      const crumbs: Crumb[] = [{ label: g.label }];
      if (base && base !== exact) crumbs.push({ label: base.label, to: base.to });
      crumbs.push({ label: exact.label });
      return crumbs;
    }
  }
  for (const d of DETAIL_TITLES) {
    if (d.pattern.test(pathname)) {
      const parent = NAV_ITEMS.find((i) => i.to === d.parent || i.to === d.parent.split('?')[0]);
      const group = NAV_GROUPS.find((g) => g.items.some((i) => i === parent));
      return [...(group ? [{ label: group.label }] : []), ...(parent ? [{ label: parent.label, to: parent.to }] : []), { label: d.label }];
    }
  }
  return [];
}

/** Is a nav item active for the current location? Tab-based items win over their base page. */
export function isNavActive(item: NavItem, pathname: string, search: string): boolean {
  const [path, query] = item.to.split('?');
  const tab = new URLSearchParams(search).get('tab');
  if (query) {
    const wanted = new URLSearchParams(query).get('tab');
    return pathname === path && tab === wanted;
  }
  if (item.end) {
    if (pathname !== path) return path === '/' ? false : pathname.startsWith(path + '/');
    // Base page is active unless a sibling tab item claims the current tab.
    return !tab || !NAV_ITEMS.some((i) => i !== item && i.to === `${path}?tab=${tab}`);
  }
  return pathname === path || pathname.startsWith(path + '/');
}
