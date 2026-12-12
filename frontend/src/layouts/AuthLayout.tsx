import { Activity, GitCompareArrows, ShieldCheck, Workflow } from 'lucide-react';
import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authApi } from '@/services/api';

const POINTS: [typeof Workflow, string][] = [
  [Workflow, 'Durable daily automation with retries and a full audit trail'],
  [GitCompareArrows, 'Deterministic reconciliation — uncertain matches are never auto-confirmed'],
  [ShieldCheck, 'Read-only by design: no payments, transfers or account changes'],
];

/**
 * Public shell for sign-in, setup, invitations and account-recovery pages.
 * Brand panel on large screens; a single centred card everywhere else. Safe down to 320px.
 */
export function AuthLayout({ children, title, subtitle, footer }: { children: ReactNode; title: string; subtitle: string; footer?: ReactNode }) {
  const { data } = useQuery({ queryKey: ['public-brand'], queryFn: authApi.setupStatus, enabled: false });
  const brand = data?.brand_name ?? 'Meridian';
  return (
    <div className="min-h-screen grid lg:grid-cols-[1fr_1.1fr] bg-canvas">
      <section className="hidden lg:flex relative overflow-hidden bg-brand-900 text-white p-12 flex-col justify-between">
        <div className="absolute inset-0 opacity-[0.06]" aria-hidden
          style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)', backgroundSize: '22px 22px' }} />
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-brand-500/30 blur-3xl" aria-hidden />
        <div className="absolute -left-20 bottom-0 h-72 w-72 rounded-full bg-accent-500/15 blur-3xl" aria-hidden />
        <div className="relative flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/20"><Activity className="h-5 w-5" /></div>
          <div><div className="text-lg font-semibold tracking-tight">{brand}</div><div className="text-[12px] text-white/60">Global Banking Platform</div></div>
        </div>
        <div className="relative max-w-md">
          <h2 className="text-[30px] leading-tight font-semibold tracking-tight">Set up once. Let automation handle the daily banking routine.</h2>
          <p className="mt-4 text-white/70 text-[15px] leading-relaxed">Collect balances and statements, extract transactions and reconcile every account — across banks, countries and currencies.</p>
          <ul className="mt-8 space-y-4 text-[14px]">
            {POINTS.map(([Icon, text], i) => (
              <li key={i} className="flex gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15"><Icon className="h-4 w-4 text-accent-300" /></span><span className="text-white/85 leading-7">{text}</span></li>
            ))}
          </ul>
        </div>
        <p className="relative text-[12px] text-white/45">© {new Date().getFullYear()} {brand}. Banking data is accessed only through authorised channels.</p>
      </section>
      <section className="relative flex items-center justify-center px-4 py-10 sm:px-8 overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(var(--surface-2))_0%,transparent_60%)] dark:opacity-60" aria-hidden />
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="relative w-full max-w-[440px]">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-700 text-white dark:bg-brand-500"><Activity className="h-4 w-4" /></div>
            <div className="leading-tight"><div className="text-[15px] font-semibold text-ink">{brand}</div><div className="text-[11px] text-muted">Global Banking Platform</div></div>
          </div>
          <div className="card p-6 sm:p-8 shadow-raised">
            <h1 className="text-[22px] sm:text-2xl font-semibold tracking-tight text-ink">{title}</h1>
            <p className="mt-1.5 text-sm text-muted leading-relaxed">{subtitle}</p>
            <div className="mt-6">{children}</div>
          </div>
          {footer && <div className="mt-5 text-center text-sm text-muted">{footer}</div>}
        </motion.div>
      </section>
    </div>
  );
}
