/* featureos:table-standard-format1@1.8.2 */
import { motion, useReducedMotion } from 'framer-motion';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDownToLine, CheckCircle2, Database, GitCompareArrows, KeyRound, Send } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { Badge, Button, Card, CardHeader } from '@/components/ui/primitives';
import { MetricCard, Notice, PageHeader, Tabs } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { ErrorState, CardsSkeleton } from '@/components/ui/States';
import { GatewayPanel } from '@/features/finzola/GatewayPanel';
import { MatchPanel } from '@/features/finzola/MatchPanel';
import { OutboundPanel } from '@/features/finzola/OutboundPanel';
import { finzolaApi } from '@/features/finzola/api';
import { useAuth } from '@/stores/auth';

type Tab = 'data' | 'start' | 'import' | 'match' | 'send';
export default function Finzola() {
  const reduced = useReducedMotion();
  const can = useAuth(s => s.can);
  const read = can('settings:read') && can('accounts:read');
  const edit = can('settings:manage');
  const [params,setParams]=useSearchParams();
  const chosen=params.get('tab');
  const tab:Tab=['start','data','import','match','send'].includes(chosen??'')?chosen as Tab:'start';
  const setTab=(value:Tab)=>setParams({tab:value});
  const [itemPage, setItemPage] = useState(1);
  const [deliveryPage, setDeliveryPage] = useState(1);
  const config = useQuery({ queryKey: ['finzola', 'config'], queryFn: finzolaApi.config, enabled: read, refetchInterval: 5000 });
  const pipeline = useQuery({ queryKey: ['finzola', 'pipeline', itemPage], queryFn: () => finzolaApi.pipeline(itemPage), enabled: read, refetchInterval: 5000 });
  const outbound = useQuery({ queryKey: ['finzola', 'outbound', deliveryPage], queryFn: () => finzolaApi.outbound(deliveryPage), enabled: read, refetchInterval: 5000 });
  if (!read) return <Notice>You need integration settings and account read access to view Finzola.</Notice>;
  const error = config.error || pipeline.error || outbound.error;
  if (error) return <Card><ErrorState error={error} onRetry={() => { config.refetch(); pipeline.refetch(); outbound.refetch(); }} /></Card>;
  if (!config.data || !pipeline.data || !outbound.data) return <CardsSkeleton />;
  const cfg = config.data, pipe = pipeline.data, out = outbound.data;
  const steps = [
    { label: 'Connect the gateway', description: 'Save your gateway key and select the domains you are allowed to read.', icon: KeyRound, done: cfg.configured, tab: 'import' as Tab },
    { label: 'Import expenses', description: 'Fetch once or set 5, 15 or 60 minute polling. Review freshness and errors.', icon: ArrowDownToLine, done: !!cfg.state.expenses?.last_success && !cfg.state.expenses.error, tab: 'import' as Tab },
    { label: 'Match bank payments', description: 'Map external organizations to local accounts, then review genuine statement evidence.', icon: GitCompareArrows, done: pipe.mappings.some(m => m.enabled), tab: 'match' as Tab },
    { label: 'Send to Finzola', description: 'Verify each organization destination. Enable automatic results or preview and send a bank debit.', icon: Send, done: out.destinations.some(d => d.verified), tab: 'send' as Tab },
  ];
  const records = Object.values(cfg.state).reduce((n,state)=>n+(state?.count??0),0);
  const completed = steps.filter(s => s.done).length;
  return <>
    <PageHeader title="Finzola workspace" subtitle="Bring approved expenses into your banking workflow, compare them with reviewed bank records, and track acknowledged delivery back to Finzola." actions={<Button variant="secondary" icon={<Database className="h-4 w-4" />} onClick={()=>setTab('data')}>View fetched data</Button>} />
    <motion.div initial={reduced ? false : {opacity:0,y:8}} animate={{opacity:1,y:0}} className="relative mb-5 overflow-hidden rounded-2xl bg-brand-900 p-6 text-white sm:p-8">
      <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full bg-brand-500/30 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -left-10 -bottom-24 h-56 w-56 rounded-full bg-accent-500/15 blur-3xl" />
      <div className="relative flex flex-wrap items-center justify-between gap-5"><div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-200">Finzola connection</p><h2 className="mt-2 text-2xl font-semibold tracking-tight">Your expenses. A clearer picture.</h2><p className="mt-2 max-w-xl text-sm text-brand-100/90 leading-relaxed">Browse imported records, review bank matches and follow each delivery from one workspace.</p></div>
        <div className="flex gap-3"><div className="rounded-xl border border-white/15 bg-white/10 px-5 py-4"><p className="text-3xl font-semibold num">{records}</p><p className="mt-1 text-[12.5px] text-brand-100/90">Records across imported domains</p></div>
          <div className="hidden sm:block rounded-xl border border-white/15 bg-white/10 px-5 py-4"><p className="text-3xl font-semibold num">{completed}<span className="text-base text-brand-200">/{steps.length}</span></p><p className="mt-1 text-[12.5px] text-brand-100/90">Setup steps complete</p></div></div></div>
      <div className="relative mt-5 flex flex-wrap gap-2">{cfg.domains.map(domain=>{const state=cfg.state[domain];return <span key={domain} className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs capitalize transition-colors hover:bg-white/20"><span aria-hidden="true" className={clsx('mr-2 inline-block h-2 w-2 rounded-full', state?.error?'bg-amber-300':state?.last_success?'bg-accent-300':'bg-white/40')} />{domain} · {state?.error?'Access issue':state?.last_success?`${state.count} records`:'Not fetched'}</span>;})}</div>
    </motion.div>
    <div className="mb-5 grid grid-cols-2 gap-4 xl:grid-cols-4">
      <MetricCard label="Gateway" value={cfg.configured ? 'Key saved' : 'Not configured'} tone={cfg.configured ? 'brand' : 'slate'} icon={<KeyRound />} />
      <MetricCard label="Enabled account routes" value={pipe.mappings.filter(m => m.enabled).length} tone="accent" icon={<GitCompareArrows />} />
      <MetricCard label="Expected payments" value={pipe.total} tone="slate" icon={<ArrowDownToLine />} />
      <MetricCard label="Verified destinations" value={out.destinations.filter(d => d.verified).length} tone="olive" icon={<Send />} />
    </div>
    <div className="mb-5"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'start', label: 'Start here' }, { value: 'data', label: 'Fetched data' }, { value: 'import', label: 'Import expenses' }, { value: 'match', label: 'Match bank payments' }, { value: 'send', label: 'Send to Finzola' }]} /></div>
    {tab === 'start' && <div className="space-y-4"><Card><CardHeader title="Set up the complete flow" subtitle="Gateway access and webhook delivery use different keys. Nothing is sent externally until you configure and verify a destination and authorize a send or automatic results." />
      <ol className="grid gap-4 md:grid-cols-2">{steps.map((step, i) => <li key={step.label} className={clsx('rounded-xl border p-5 transition-colors', step.done ? 'border-olive-200 bg-olive-50/40 dark:border-olive-800/60 dark:bg-olive-900/10' : 'border-line hover:border-line-strong')}>
        <div className="mb-3 flex items-center gap-3"><span className={clsx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', step.done ? 'bg-olive-100 text-olive-700 dark:bg-olive-900/40 dark:text-olive-300' : 'bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200')}>{step.done ? <CheckCircle2 className="h-4 w-4" /> : <step.icon className="h-4 w-4" />}</span>
          <h3 className="font-medium text-ink"><span className="text-muted num mr-1.5">{i + 1}.</span>{step.label}</h3><Badge tone={step.done ? 'success' : 'neutral'} className="ml-auto">{step.done ? 'Set up' : 'Next step'}</Badge></div>
        <p className="mb-4 text-sm text-muted leading-relaxed">{step.description}</p><Button variant="outline" size="sm" onClick={() => setTab(step.tab)}>Open {step.label.toLowerCase()}</Button></li>)}</ol></Card>
      <Notice>Finzola approval or “paid” status is not proof of a bank payment. This workspace imports expectations and comparison results; it never moves money or approves expenses. <Link className="link" to="/statements">Manage bank statements</Link></Notice></div>}
    {tab === 'data' && <GatewayPanel config={cfg} editable={edit} recordsOnly />}
    {tab === 'import' && <GatewayPanel config={cfg} editable={edit} />}
    {tab === 'match' && <MatchPanel pipeline={pipe} editable={edit && can('reconciliation:write')} page={itemPage} setPage={setItemPage} />}
    {tab === 'send' && <OutboundPanel outbound={out} editable={edit && can('transactions:read')} page={deliveryPage} setPage={setDeliveryPage} />}
    <Card className="mt-5" padded={false}><div className="p-5 pb-0"><CardHeader title="Recent integration activity" subtitle="Pending, failed and completed operations stay visible. A completed fetch with partial failures is shown in domain freshness above." /></div>
      <DataTable rows={pipe.jobs} rowKey={job => job.id} pageSize={10} ariaLabel="Recent integration activity" toolbar={{ search: true, exportName: 'finzola-activity' }}
        empty={<p className="p-5 text-sm text-muted">No Finzola jobs yet. Start by configuring the gateway.</p>}
        columns={[
          { key: 'type', header: 'Operation', label: 'Operation', type: 'text', sortable: true, filterable: true, mobile: 'title', value: job => job.type.replace('finzola_', '').replace(/_/g, ' '), cell: job => <span className="text-sm font-medium text-ink capitalize">{job.type.replace('finzola_', '').replace(/_/g, ' ')}</span> },
          { key: 'detail', header: 'Details', label: 'Details', type: 'text', fill: true, mobile: 'field', value: job => job.error || job.progress || (job.result.partial_failure ? 'Partial domain failure; inspect freshness' : ''), cell: job => <span className="text-[12.5px] text-muted">{job.error || job.progress || (job.result.partial_failure ? 'Partial domain failure; inspect freshness' : '')}</span> },
          { key: 'status', header: 'Status', label: 'Status', type: 'status', sortable: true, filterable: true, mobile: 'meta', value: job => job.status.replace(/_/g, ' '), cell: job => <Badge dot tone={job.status === 'failed' ? 'warning' : job.status === 'succeeded' ? 'success' : 'neutral'}>{job.status.replace(/_/g, ' ')}</Badge> },
        ]} /></Card>
  </>;
}
