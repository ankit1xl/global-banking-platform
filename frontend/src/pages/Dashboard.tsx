import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDownLeft, ArrowRight, ArrowUpRight, Banknote, Building2, CheckCircle2, FileClock, GitCompareArrows,
  Landmark, Play, Wallet, Workflow } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Badge, Button, Card, CardHeader, Checkbox, Initials, StatusBadge } from '@/components/ui/primitives';
import { MetricCard, Notice, PageHeader, SectionHeader } from '@/components/ui/layout';
import { CardsSkeleton, EmptyState, ErrorState } from '@/components/ui/States';
import { BalanceArea, Donut, FlowBars, HBars, RateLine } from '@/features/charts/Charts';
import { useAction } from '@/hooks/useMutationToast';
import { accountsApi, analyticsApi, automationApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { dateTime, money, num, relative } from '@/utils/format';

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="rounded-lg bg-surface-2 p-3"><p className="text-[12px] text-muted">{label}</p><p className="mt-0.5 text-sm font-medium text-ink num">{value}</p></div>;
}

function CountBadges({ counts }: { counts: Partial<Record<string, number>> }) {
  const entries = Object.entries(counts).filter((e): e is [string, number] => e[1] !== undefined);
  if (!entries.length) return <span className="text-sm text-muted">No jobs yet</span>;
  return <div className="flex flex-wrap gap-2">{entries.map(([k, v]) => <span key={k} className="inline-flex items-center gap-1.5"><StatusBadge status={k} /><span className="text-sm num text-ink">{v}</span></span>)}</div>;
}

export default function Dashboard() {
  const [confirmRun, setConfirmRun] = useState(false);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const accounts = useQuery({queryKey:['accounts'],queryFn:()=>accountsApi.list(),enabled:confirmRun});
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const summary = useQuery({ queryKey: ['analytics', 'summary'], queryFn: () => analyticsApi.summary(), refetchInterval: 60_000 });
  const hist = useQuery({ queryKey: ['analytics', 'hist', 90], queryFn: () => analyticsApi.balanceHistory(90) });
  const flow = useQuery({ queryKey: ['analytics', 'flow', 30], queryFn: () => analyticsApi.cashFlow(30) });
  const monthly = useQuery({ queryKey: ['analytics', 'monthly'], queryFn: () => analyticsApi.monthly(12) });
  const dist = useQuery({ queryKey: ['analytics', 'dist'], queryFn: () => analyticsApi.distributions() });
  const perf = useQuery({ queryKey: ['analytics', 'perf'], queryFn: () => analyticsApi.reconPerformance(12) });
  const runNow = useAction(() => { if (!selectedAccounts.length) throw new Error('Choose at least one bank account.'); return automationApi.runNow(selectedAccounts); }, { success: (r) => r.message ?? `${r.jobs_created} bank request(s) queued`,
    invalidate: [['automation'], ['jobs']], onSuccess: () => setConfirmRun(false) });

  if (summary.isError) return <Card><ErrorState error={summary.error} onRetry={() => summary.refetch()} /></Card>;
  const s = summary.data;
  const ccy = s?.reporting_currency ?? 'GBP';

  if (s && s.total_accounts === 0) {
    return (
      <>
        <PageHeader title="Welcome to Meridian" subtitle="Connect your bank accounts once, switch automation on, and let the platform handle collection, extraction and reconciliation every day." />
        <Card>
          <EmptyState icon={<Landmark className="h-6 w-6" />} title="No bank accounts yet"
            body="Add your bank account and complete a verified bank check or upload a real statement. Figures appear only after data is available."
            action={<div className="flex flex-wrap justify-center gap-2">
              {can('accounts:write') && <Button onClick={() => navigate('/accounts?add=1')} icon={<Wallet className="h-4 w-4" />}>Add bank account</Button>}
            </div>} />
        </Card>
      </>
    );
  }

  const reported = s?.reported_balance.total_reporting;
  const unconv = s ? [...new Set([...s.reported_balance.unconverted_currencies, ...s.fx_missing])] : [];
  const jobs = s?.automation.jobs_24h ?? {};
  const recon = s?.reconciliation;
  const totalTx = Object.values(recon?.by_status ?? {}).reduce((a, b) => a + b, 0);
  const matchedTx = (recon?.by_status.matched ?? 0) + (recon?.by_status.manual ?? 0);
  const automationHealthy = s && s.failed_connections.length === 0 && (s.account_automation?.healthy ?? 0) > 0
    && Object.keys(s.account_automation ?? {}).every((k) => ['healthy', 'scheduled', 'running'].includes(k));
  const spending = dist.data?.categories.filter((c) => c.debits > 0).slice(0, 7).map((c) => ({ name: c.name, value: c.debits, colour: c.colour })) ?? [];

  return (
    <>
      <PageHeader title="Dashboard"
        subtitle={s ? `Consolidated view in ${ccy}. Balances are labelled by type and source; conversions use recorded exchange rates.` : undefined}
        badge={s && s.demo_accounts > 0 ? <Badge tone="demo">Includes demo data</Badge> : undefined}
        actions={can('automation:manage') && <Button onClick={() => setConfirmRun(true)} loading={runNow.isPending} icon={<Play className="h-4 w-4" />}>Run collection now</Button>} />

      {s && s.demo_accounts > 0 && (
        <Notice tone="demo" title="Demo data present" className="mb-4">
          {s.demo_accounts} of {s.total_accounts} account(s) use the Demo Bank Simulator. Demo figures are synthetic and flagged throughout.
        </Notice>
      )}
      {unconv.length > 0 && (
        <Notice tone="warning" title="Exchange rates missing" className="mb-4"
          action={<Button size="sm" variant="outline" onClick={() => navigate('/balances')}>Add rates</Button>}>
          No rate to {ccy} for {unconv.join(', ')}. Those balances are excluded from consolidated totals.
        </Notice>
      )}

      {!s ? <CardsSkeleton n={4} /> : (
        <div className="grid grid-cols-1 xs:grid-cols-2 xl:grid-cols-4 gap-4">
          <MetricCard label="Combined reported balance" value={money(reported, ccy)} icon={<Banknote />}
            sub={`${s.reported_balance.accounts} account(s) · best available per account`} />
          <MetricCard label="Available balance" tone="olive" icon={<Wallet />}
            value={s.balances.available.total_reporting !== null ? money(s.balances.available.total_reporting, ccy) : '—'}
            sub={s.balances.available.accounts ? `${s.balances.available.accounts} account(s) report available` : 'Not reported by providers'} />
          <MetricCard label="Ledger balance" tone="slate" icon={<Building2 />}
            value={s.balances.ledger.total_reporting !== null ? money(s.balances.ledger.total_reporting, ccy) : '—'}
            sub={s.balances.ledger.oldest_as_of ? `Oldest snapshot ${relative(s.balances.ledger.oldest_as_of)}` : 'No ledger balances yet'} />
          <MetricCard label="Bank accounts" tone="accent" icon={<Landmark />} value={`${s.total_accounts}`} sub={`${s.live_accounts} real account(s)`}
            footer={<Link to="/accounts" className="link inline-flex items-center gap-1">Manage accounts <ArrowRight className="h-3.5 w-3.5" /></Link>} />
          <MetricCard label="Credits · 30 days" tone="olive" icon={<ArrowDownLeft />} value={money(s.credits_30d, ccy)} sub={`${num(s.transactions_30d)} transactions`} />
          <MetricCard label="Debits · 30 days" tone="brand" icon={<ArrowUpRight />} value={money(s.debits_30d, ccy)}
            sub={`Net ${money((s.credits_30d ?? 0) - (s.debits_30d ?? 0), ccy, { sign: true })}`} />
          <MetricCard label="Unmatched transactions" tone={recon && recon.unmatched > 0 ? 'amber' : 'olive'} icon={<GitCompareArrows />} value={num(recon?.unmatched)}
            sub={`${num(recon?.suggested)} suggested · ${totalTx ? Math.round((matchedTx / totalTx) * 100) : 0}% matched overall`}
            footer={<Link to="/reconciliation" className="link inline-flex items-center gap-1">Review reconciliation <ArrowRight className="h-3.5 w-3.5" /></Link>} />
          <MetricCard label="Pending statements" tone={s.pending_statements ? 'amber' : 'slate'} icon={<FileClock />} value={num(s.pending_statements)} sub="Awaiting processing or review"
            footer={<Link to="/statements" className="link inline-flex items-center gap-1">Open statements <ArrowRight className="h-3.5 w-3.5" /></Link>} />
        </div>
      )}

      <SectionHeader title="Balances & automation" className="mt-8" />
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Card className="xl:col-span-2 min-w-0">
          <CardHeader title="Balance history" subtitle={hist.data?.basis ?? 'End-of-day balances, last 90 days'} />
          {hist.data?.series.some((p) => p.balance !== null) ? <BalanceArea data={hist.data.series} currency={ccy} />
            : <EmptyState title="No balance history available" body="Recorded bank balances appear here after a verified sync or processed statement." />}
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Automation" icon={<Workflow className="h-4 w-4" />}
            action={s && <Badge tone={s.automation.master_enabled ? (s.automation.paused ? 'warning' : 'success') : 'neutral'} dot>
              {s.automation.master_enabled ? (s.automation.paused ? 'Paused' : 'On') : 'Off'}</Badge>} />
          {s && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Fact label="Next run" value={s.automation.next_run_at ? dateTime(s.automation.next_run_at) : '—'} />
                <Fact label="Last run" value={relative(s.automation.last_run_at)} />
              </div>
              <div><p className="eyebrow mb-2">Jobs · last 24 hours</p><CountBadges counts={jobs} /></div>
              {s.failed_connections.length > 0 ? (
                <div>
                  <p className="eyebrow mb-2">Connections needing attention</p>
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {s.failed_connections.slice(0, 4).map((c) => (
                      <li key={c.id} className="flex items-center gap-2.5 px-3 py-2 text-sm">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden /><span className="truncate text-ink">{c.institution}</span>
                        <span className="ml-auto shrink-0"><StatusBadge status={c.status} /></span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : automationHealthy ? <p className="flex items-center gap-2 text-sm text-olive-700 dark:text-olive-400"><CheckCircle2 className="h-4 w-4" />All automated accounts syncing</p> : null}
              {s.account_automation && Object.keys(s.account_automation).length > 0 && (
                <div><p className="eyebrow mb-2">Accounts by automation status</p><CountBadges counts={s.account_automation} /></div>
              )}
              <Link to="/automation" className="link inline-flex items-center gap-1 text-sm">Open Automation Center <ArrowRight className="h-3.5 w-3.5" /></Link>
            </div>
          )}
        </Card>
      </div>

      <SectionHeader title="Money movement" subtitle={`Recorded transactions · ${ccy}`} className="mt-8" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="min-w-0">
          <CardHeader title="Cash inflow and outflow" subtitle="Daily, last 30 days" />
          {flow.data && (s?.transactions_30d ?? 0) > 0 ? <FlowBars data={flow.data.series} currency={ccy} />
            : <EmptyState title="No transactions recorded" body="Upload a real statement or complete a bank sync to see money in and out." />}
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Monthly banking activity" subtitle="Credits and debits, 12 months" />
          {monthly.data?.series.some((p) => p.count > 0) ? <FlowBars data={monthly.data.series} currency={ccy} xKey="month" inKey="credits" outKey="debits" />
            : <EmptyState title="No monthly activity recorded" />}
        </Card>
      </div>

      <SectionHeader title="Distribution" className="mt-8" />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="min-w-0">
          <CardHeader title="Balance by bank" subtitle={`Converted to ${ccy}`} />
          {dist.data && dist.data.banks.length ? <Donut data={dist.data.banks} currency={ccy} /> : <EmptyState title="No balances yet" />}
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Balance by currency" subtitle="Original currency amounts" />
          {dist.data && dist.data.currencies.length ? (
            <ul className="divide-y divide-line">
              {dist.data.currencies.map((c) => (
                <li key={c.currency} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <Initials name={c.currency} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink num">{money(c.original, c.currency)}</p>
                    <p className="text-[12px] text-muted num">{c.converted !== null ? `≈ ${money(c.converted, ccy)}` : 'No exchange rate'}</p>
                  </div>
                  {c.converted === null && <Badge tone="warning">No rate</Badge>}
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No balances yet" />}
        </Card>
        <Card className="min-w-0">
          <CardHeader title="Spending by category" subtitle="Debits, last 30 days" />
          {spending.length ? <HBars data={spending} currency={ccy} /> : <EmptyState title="No categorised spending" />}
        </Card>
      </div>

      <Card className="mt-4 min-w-0">
        <CardHeader title="Reconciliation performance" subtitle="Weekly confirmed-match rate and exceptions" />
        {perf.data?.series.some((p) => p.bank > 0) ? <RateLine data={perf.data.series} />
          : <EmptyState title="No reconciliation runs yet" body="Runs appear here once statements have been reconciled." />}
      </Card>

      <Modal open={confirmRun} onClose={()=>setConfirmRun(false)} title="Choose banks to run collection" description="Select one or multiple accounts. Only these accounts will run; bank approval may be required."
        footer={<><Button variant="outline" onClick={()=>setConfirmRun(false)}>Cancel</Button>
          <Button disabled={!selectedAccounts.length} loading={runNow.isPending} onClick={()=>runNow.mutate(undefined)}>Run {selectedAccounts.length} selected account(s)</Button></>}>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={()=>setSelectedAccounts(accounts.data?.filter(a=>!a.is_demo).map(a=>a.id) ?? [])}>Select all accounts</Button><Button size="sm" variant="ghost" onClick={()=>setSelectedAccounts([])}>Clear selection</Button></div>
          {accounts.isLoading && <p className="text-sm text-muted">Loading your bank accounts...</p>}{accounts.error && <Notice tone="danger">{accounts.error.message}</Notice>}
          <ul className="divide-y divide-line rounded-lg border border-line">
            {accounts.data?.filter(a=>!a.is_demo).map(a=>{const on=selectedAccounts.includes(a.id);return <li key={a.id}>
              <label className={`flex cursor-pointer items-start gap-3 px-3 py-3 transition-colors hover:bg-surface-2 ${on?'bg-brand-50/60 dark:bg-brand-900/20':''}`}>
                <span className="pt-0.5"><Checkbox label={`${a.institution.name} ${a.nickname}`} checked={on} onChange={v=>setSelectedAccounts(v?[...selectedAccounts,a.id]:selectedAccounts.filter(id=>id!==a.id))}/></span>
                <span className="min-w-0"><strong className="block text-sm text-ink">{a.institution.name}</strong><span className="block text-sm text-muted truncate">{a.nickname} · {a.account_number_masked}</span><span className="text-xs text-muted">{a.country_code} · {a.currency} · {a.account_type.replaceAll('_',' ')}</span></span>
              </label></li>;})}
          </ul>
          {runNow.error && <Notice tone="danger">{runNow.error.message}</Notice>}
        </div>
      </Modal>
    </>
  );
}
