import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, ChevronRight, Info, X, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { breadcrumbsFor, type Crumb } from '@/app/routes';
import { useUi } from '@/stores/ui';

/** Breadcrumb trail. Derived from the route map when `items` is omitted. */
export function Breadcrumbs({ items, className }: { items?: Crumb[]; className?: string }) {
  const location = useLocation();
  const crumbs = items ?? breadcrumbsFor(location.pathname, location.search);
  if (!crumbs.length) return null;
  return (
    <nav aria-label="Breadcrumb" className={clsx('flex items-center gap-1 text-[12.5px] text-muted min-w-0', className)}>
      <ol className="flex items-center gap-1 min-w-0 flex-wrap">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${c.label}-${i}`} className="flex items-center gap-1 min-w-0">
              {c.to && !last ? <Link to={c.to} className="hover:text-ink truncate">{c.label}</Link>
                : <span className={clsx('truncate', last && 'text-ink font-medium')} aria-current={last ? 'page' : undefined}>{c.label}</span>}
              {!last && <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/**
 * Standard page header: breadcrumb › title › short description › primary actions.
 * `eyebrow` is kept for compatibility; when provided it replaces the automatic breadcrumb.
 */
export function PageHeader({ title, subtitle, actions, eyebrow, breadcrumbs, badge }: { title: ReactNode; subtitle?: ReactNode;
  actions?: ReactNode; eyebrow?: ReactNode; breadcrumbs?: Crumb[] | false; badge?: ReactNode }) {
  return (
    <div className="mb-6">
      {/* The desktop top bar already shows the trail, so the in-page breadcrumb is for narrower screens. */}
      {breadcrumbs !== false && (breadcrumbs || !eyebrow
        ? <Breadcrumbs items={breadcrumbs || undefined} className="mb-2 lg:hidden" />
        : <div className="mb-1.5 eyebrow">{eyebrow}</div>)}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[22px] sm:text-[24px] leading-tight font-semibold tracking-tight text-ink truncate">{title}</h1>
            {badge}
          </div>
          {subtitle && <p className="mt-1 text-[13.5px] text-muted max-w-3xl leading-relaxed">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
      </div>
    </div>
  );
}

/** Section heading inside a page (between groups of cards or tables). */
export function SectionHeader({ title, subtitle, actions, className }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between mb-3', className)}>
      <div className="min-w-0">
        <h2 className="text-[16px] font-semibold text-ink">{title}</h2>
        {subtitle && <p className="text-[13px] text-muted mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

type MetricTone = 'brand' | 'olive' | 'accent' | 'amber' | 'red' | 'slate';
const METRIC_TONES: Record<MetricTone, string> = {
  brand: 'bg-brand-50 text-brand-700 dark:bg-brand-900/50 dark:text-brand-200',
  olive: 'bg-olive-50 text-olive-700 dark:bg-olive-900/30 dark:text-olive-300',
  accent: 'bg-accent-50 text-accent-700 dark:bg-accent-700/20 dark:text-accent-300',
  amber: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  red: 'bg-danger-50 text-danger-700 dark:bg-danger-700/20 dark:text-red-300',
  slate: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
};

/**
 * Financial summary metric. Values always come from backend data; `delta` is shown only when supplied
 * (never fabricated) and should describe a real comparison.
 */
export function MetricCard({ label, value, sub, icon, tone = 'brand', footer, delta, loading, className }: { label: string; value: ReactNode;
  sub?: ReactNode; icon?: ReactNode; tone?: MetricTone; footer?: ReactNode; loading?: boolean;
  delta?: { value: string; direction: 'up' | 'down' | 'flat'; positive?: boolean; label?: string }; className?: string }) {
  return (
    <div className={clsx('card p-4 sm:p-5 flex flex-col min-h-[112px]', className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[12.5px] font-medium text-muted leading-snug">{label}</p>
        {icon && <div className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg [&>svg]:h-4 [&>svg]:w-4', METRIC_TONES[tone])}>{icon}</div>}
      </div>
      {loading ? <div className="mt-3 h-7 w-32 rounded-md bg-line/60 animate-pulse" aria-hidden />
        : <div className="mt-2 text-[22px] sm:text-[24px] leading-tight font-semibold tracking-tight text-ink num break-words">{value}</div>}
      {(sub || delta) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-muted">
          {delta && (
            <span className={clsx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium num',
              delta.direction === 'flat' ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                : delta.positive ? 'bg-olive-50 text-olive-700 dark:bg-olive-900/30 dark:text-olive-300'
                  : 'bg-danger-50 text-danger-700 dark:bg-danger-700/20 dark:text-red-300')}>
              {delta.direction === 'up' ? '↑' : delta.direction === 'down' ? '↓' : '→'} {delta.value}
            </span>
          )}
          {delta?.label && <span>{delta.label}</span>}
          {sub && <span className="min-w-0">{sub}</span>}
        </div>
      )}
      {footer && <div className="mt-auto pt-3 text-[12.5px]">{footer}</div>}
    </div>
  );
}

/** Compatibility alias for existing pages. */
export function StatCard(props: Parameters<typeof MetricCard>[0]) { return <MetricCard {...props} />; }

export function Tabs<T extends string>({ tabs, value, onChange, variant = 'underline', className }: { tabs: { value: T; label: ReactNode; count?: number; icon?: ReactNode }[];
  value: T; onChange: (v: T) => void; variant?: 'underline' | 'pills'; className?: string }) {
  if (variant === 'pills') {
    return (
      <div role="tablist" className={clsx('inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-surface-2 p-1 gap-0.5', className)}>
        {tabs.map((t) => (
          <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
            className={clsx('relative whitespace-nowrap rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors inline-flex items-center gap-1.5',
              value === t.value ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink')}>
            {t.icon}{t.label}
            {t.count !== undefined && <span className="rounded-full bg-line/70 px-1.5 text-[11px] num">{t.count}</span>}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div role="tablist" className={clsx('flex gap-1 overflow-x-auto border-b border-line -mx-1 px-1', className)}>
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={value === t.value} onClick={() => onChange(t.value)}
          className={clsx('relative whitespace-nowrap px-3 py-2.5 text-[13.5px] font-medium transition-colors',
            value === t.value ? 'text-ink' : 'text-muted hover:text-ink')}>
          <span className="inline-flex items-center gap-2">{t.icon}{t.label}
            {t.count !== undefined && <span className="rounded-full bg-surface-2 border border-line px-1.5 text-[11px] num">{t.count}</span>}
          </span>
          {value === t.value && <motion.span layoutId="tab-underline" className="absolute inset-x-2 -bottom-px h-0.5 rounded bg-brand-600 dark:bg-brand-300" />}
        </button>
      ))}
    </div>
  );
}

const ICONS = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info };
const ICON_TONE = { success: 'text-olive-600', error: 'text-danger-600', warning: 'text-amber-600', info: 'text-accent-600' };

export function Toaster() {
  const { toasts, dismiss } = useUi();
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-[80] flex flex-col items-center gap-2 p-4 sm:items-end">
      <AnimatePresence>
        {toasts.map((t) => {
          const Icon = ICONS[t.kind];
          return (
            <motion.div key={t.id} layout initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }} role={t.kind === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto w-full max-w-sm card shadow-pop p-3.5 flex gap-3">
              <Icon className={clsx('h-5 w-5 shrink-0', ICON_TONE[t.kind])} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{t.title}</p>
                {t.body && <p className="mt-0.5 text-[13px] text-muted break-words">{t.body}</p>}
              </div>
              <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="text-muted hover:text-ink"><X className="h-4 w-4" /></button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export function KeyValue({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 2 | 3 | 4 }) {
  return (
    <dl className={clsx('grid gap-x-6 gap-y-4 grid-cols-1 xs:grid-cols-2', cols >= 3 && 'lg:grid-cols-3', cols === 4 && 'xl:grid-cols-4')}>
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-[12px] text-muted">{i.label}</dt>
          <dd className="mt-0.5 text-sm font-medium text-ink break-words">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({ tone = 'info', title, children, action, className }: { tone?: 'info' | 'warning' | 'demo' | 'danger' | 'success';
  title?: ReactNode; children: ReactNode; action?: ReactNode; className?: string }) {
  const t = {
    info: 'border-accent-200 bg-accent-50 text-accent-700 dark:border-accent-700/40 dark:bg-accent-700/10 dark:text-accent-200',
    success: 'border-olive-200 bg-olive-50 text-olive-800 dark:border-olive-800/60 dark:bg-olive-900/20 dark:text-olive-200',
    warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-100',
    demo: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-900 dark:border-fuchsia-900/60 dark:bg-fuchsia-950/30 dark:text-fuchsia-100',
    danger: 'border-danger-200 bg-danger-50 text-danger-700 dark:border-danger-700/50 dark:bg-danger-700/10 dark:text-red-200',
  }[tone];
  const Icon = { info: Info, success: CheckCircle2, warning: AlertTriangle, demo: Info, danger: XCircle }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : undefined} className={clsx('rounded-lg border px-3.5 py-3 text-[13px] flex flex-col sm:flex-row sm:items-start gap-3', t, className)}>
      <Icon className="h-4 w-4 shrink-0 mt-0.5 hidden sm:block opacity-80" aria-hidden />
      <div className="flex-1 min-w-0 leading-relaxed">{title && <p className="font-semibold mb-0.5">{title}</p>}<div className="opacity-90">{children}</div></div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
