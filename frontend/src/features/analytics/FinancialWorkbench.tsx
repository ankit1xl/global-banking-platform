/* featureos:table-standard-format1@1.8.2 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, FileSearch, RotateCcw, ShieldCheck, Sparkles, Wallet } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Checkbox, Field, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { MetricCard, Notice, SectionHeader } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState, TableSkeleton } from '@/components/ui/States';
import { ChartEmpty, SeriesBars, SeriesLines } from '@/features/charts/Charts';
import { accountsApi } from '@/services/api';
import { request } from '@/services/http';
import { Money } from '@/components/Money';
import { dateTime, isoDate } from '@/utils/format';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { useAuth } from '@/stores/auth';

type BankRow = { id: string; bank_id: string; bank: string; name: string; country: string; currency: string; balance: string | null; balance_type: string | null; balance_source: string | null; source_ref: string | null; balance_date: string | null; last_sync: string | null; connection_status: string };
type Metric = { currency: string; transactions: number; credits: string; debits: string; net: string; average: string; duplicates: number; reconciliation_rate: number | null };
type History = { id: string; account_id: string; account: string; currency: string; amount: string; at: string; balance_type: string; source: string };
type Facts = { date_from: string; date_to: string; accounts: BankRow[]; balance_totals: Record<string,string>; metrics: Metric[];
  monthly: { month: string; currency: string; credits: string; debits: string }[]; daily: { date: string; currency: string; credits: string; debits: string; net: string }[];
  categories: { category: string; currency: string; debits: string }[]; account_movements: { account_id: string; account: string; currency: string; credits: string; debits: string }[];
  jobs: Record<string,number>; history: History[]; history_truncated: boolean; insights: { id: string; text: string; source: string }[];
  attention: { missing_verified_balance: number; statements_requiring_review: number; authentication_required: number } };

function Bars({ title, subtitle, data, x, keys, currency, xFormatter }: { title: string; subtitle?: string; data: Record<string, string | number>[]; x: string; keys: string[]; currency?: string; xFormatter?: (v: string) => string }) {
  return <Card className="min-w-0"><CardHeader title={title} subtitle={subtitle} />{data.length ? <SeriesBars data={data} x={x} keys={keys} currency={currency} xFormatter={xFormatter} /> : <ChartEmpty text="No matching records available." />}</Card>;
}

const balanceTypeLabel = (a: BankRow) => a.balance_type === 'statement_closing' ? 'Statement closing balance' : a.balance_source === 'browser' ? 'Bank page observation' : a.balance ? 'Bank-reported balance' : 'No data available';
const shortDay = (v: string) => v.slice(5, 10);

export function FinancialWorkbench({ mode }: { mode: 'balances' | 'analytics' }) {
  const [params] = useSearchParams(); const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const [aiConsent, setAiConsent] = useState(false);
  const [aiConsentScope, setAiConsentScope] = useState('');
  const [from, setFrom] = useState(isoDate(new Date(Date.now()-89*86400000))); const [to, setTo] = useState(isoDate(new Date()));
  const [country, setCountry] = useState(''); const [bank, setBank] = useState(''); const [currency, setCurrency] = useState(''); const [account, setAccount] = useState(params.get('account_id') ?? ''); const [direction, setDirection] = useState('');
  const [balanceSort,setBalanceSort]=useState('name');
  const [compare, setCompare] = useState<string[]>([]); const [detail, setDetail] = useState<string | null>(null);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const filters = { date_from: from, date_to: to, country, bank_id: bank, currency, account_id: account, direction, account_ids: compare.join(',') };
  const data = useQuery({ queryKey: ['financial-workbench', filters], queryFn: () => request<Facts>('/financial-workbench', { query: filters }), refetchInterval: 30000 });
  const aiConfig = useQuery({ queryKey: ['statement-ai-config'], queryFn: () => request<{configured:boolean;provider:string;model:string}>('/statement-intelligence/configuration'), enabled: mode === 'analytics' });
  const currentAiScope = JSON.stringify([aiConfig.data?.provider, aiConfig.data?.model]);
  const ai = useAction(async (scope:string) => ({...await request<{insights:{id:string;text:string;source:string}[];method:string}>('/financial-workbench/ai-insights', {method:'POST',body:{...Object.fromEntries(Object.entries(JSON.parse(scope) as Record<string,string>).filter(([,v])=>v !== '')),consent:aiConsent && aiConsentScope === currentAiScope,provider:aiConfig.data?.provider,model:aiConfig.data?.model}}),scope}));
  const facts = data.data; const selected = facts?.accounts.find((a) => a.id === detail);
  const history = selected ? facts?.history.filter((h) => h.account_id === selected.id) ?? [] : [];
  const previous = selected ? history.filter((h) => h.balance_type === selected.balance_type && h.currency === selected.currency && selected.balance_date && new Date(h.at).getTime() < new Date(selected.balance_date).getTime()).at(-1) : undefined;
  const activeFilters = [country, bank, currency, account, direction].filter(Boolean).length + (compare.length ? 1 : 0);
  const compareChoices = accounts.data?.filter((a) => (!currency || a.currency === currency) && (!country || a.country_code === country) && (!bank || a.institution.id === bank)) ?? [];
  const sortedAccounts = facts ? [...facts.accounts].sort((a,b)=>balanceSort==='high' ? (a.balance===null?1:b.balance===null?-1:Number(b.balance)-Number(a.balance)) : balanceSort==='low' ? (a.balance===null?1:b.balance===null?-1:Number(a.balance)-Number(b.balance)) : balanceSort==='date' ? (b.balance_date??'').localeCompare(a.balance_date??'') : a.name.localeCompare(b.name)) : [];
  const reset = ()=>{setCountry('');setBank('');setCurrency('');setAccount('');setDirection('');setCompare([]);setFrom(isoDate(new Date(Date.now()-89*86400000)));setTo(isoDate(new Date()));setBalanceSort('name');};

  return <div className="space-y-4">
    <Card>
      <CardHeader title={mode === 'balances' ? 'Your banks, balances & history' : 'Financial dashboard'} subtitle="Figures stay in their original currency. No missing historical points or conversion rates are invented."
        action={<>{activeFilters > 0 && <Badge tone="brand">{activeFilters} filter{activeFilters === 1 ? '' : 's'}</Badge>}<Button variant="ghost" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={reset}>Reset filters</Button></>} />
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <Field label="From date"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To date"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Country"><Select value={country} onChange={(e) => setCountry(e.target.value)}><option value="">All countries</option>{[...new Set(accounts.data?.map((a) => a.country_code) ?? [])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Bank"><Select value={bank} onChange={(e) => setBank(e.target.value)}><option value="">All banks</option>{[...new Map((accounts.data ?? []).map((a) => [a.institution.id, a.institution])).values()].map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
        <Field label="Account"><Select value={account} onChange={(e) => setAccount(e.target.value)}><option value="">All accounts</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.institution.name} | {a.nickname} | {a.account_number_masked}</option>)}</Select></Field>
        <Field label="Currency"><Select value={currency} onChange={(e) => { setCurrency(e.target.value); setCompare([]); }}><option value="">Separate view per currency</option>{[...new Set(accounts.data?.map((a) => a.currency) ?? [])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
        <Field label="Sort account balances"><Select value={balanceSort} onChange={e=>setBalanceSort(e.target.value)}><option value="name">Account name</option><option value="high">Balance high to low</option><option value="low">Balance low to high</option><option value="date">Latest balance date</option></Select></Field>
        {mode === 'analytics' && <Field label="Transaction type"><Select value={direction} onChange={(e) => setDirection(e.target.value)}><option value="">All movements</option><option value="credit">Credits</option><option value="debit">Debits</option></Select></Field>}
      </div>
      <details open className="mt-4 rounded-lg border border-line bg-surface-2/50 p-3.5">
        <summary className="cursor-pointer text-[13px] font-medium text-ink select-none">Choose accounts for this view{compare.length > 0 && <span className="ml-2 text-muted">· {compare.length} selected</span>}</summary>
        <p className="mt-1.5 text-xs text-muted leading-relaxed">Choose one currency before comparing account amounts. Charts are separated by currency. Only saved snapshots are plotted; gaps are not filled.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {compareChoices.map((a) => { const on = compare.includes(a.id); return <label key={a.id} className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px] transition-colors ${on ? 'border-brand-400 bg-brand-50 text-brand-800 dark:bg-brand-900/30 dark:text-brand-100' : 'border-line bg-surface text-ink hover:border-line-strong'}`}>
            <Checkbox label={`${a.institution.name} ${a.nickname}`} checked={on} onChange={(v) => {setAccount('');setCompare(v ? [...compare,a.id] : compare.filter((id) => id !== a.id));}} />
            <span className="truncate max-w-[260px]">{a.institution.name} · {a.nickname} · {a.account_number_masked} · {a.country_code} ({a.currency})</span></label>; })}
          {!compareChoices.length && <span className="text-xs text-muted">No accounts match the current filters.</span>}
        </div>
      </details>
    </Card>
    {data.error && <Notice tone="danger">{data.error.message}</Notice>}
    {!facts && !data.error && <Card padded={false}><TableSkeleton rows={4} cols={4} /></Card>}
    {facts && <>
      <div className="grid grid-cols-1 xs:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard label="Bank accounts" value={facts.accounts.length} icon={<Wallet />} />
        <MetricCard label="Verified balance available" value={facts.accounts.filter((a) => a.balance !== null).length} tone="olive" icon={<ShieldCheck />} />
        <MetricCard label="Balance sync required" value={facts.attention.missing_verified_balance} tone={facts.attention.missing_verified_balance ? 'amber' : 'slate'} icon={<RotateCcw />} />
        <MetricCard label="Statements needing review" value={facts.attention.statements_requiring_review} tone={facts.attention.statements_requiring_review ? 'amber' : 'slate'} icon={<FileSearch />} />
      </div>
      <Card><CardHeader title="Verified totals by currency" subtitle={`Latest eligible source for each account as of ${facts.date_to}. Statement closing values remain historical.`} />
        <div className="flex flex-wrap gap-3">{Object.entries(facts.balance_totals).map(([c,v]) => <div key={c} className="min-w-[160px] rounded-lg border border-line bg-surface-2/60 px-4 py-3"><p className="eyebrow">{c}</p><Money value={v} currency={c} className="mt-1 block text-xl font-semibold text-ink" /></div>)}
          {!Object.keys(facts.balance_totals).length && <p className="text-sm text-muted">No verified balance records available.</p>}</div></Card>
      <Card padded={false}>
        <div className="p-5 pb-2"><CardHeader className="mb-0" title="Accounts" subtitle="Select a row to see the balance detail and change within the range." /></div>
        <DataTable rows={sortedAccounts} rowKey={(a) => a.id} onRowClick={(a) => setDetail(a.id)} rowClassName={(a) => a.id === detail ? 'bg-brand-50/70 dark:bg-brand-900/20' : undefined}
          ariaLabel="Accounts" toolbar={{ search: { placeholder: 'Search accounts' }, exportName: 'workbench-accounts' }} pageSize={20}
          rowActions={(a) => [{ label: 'Balance details', icon: <Wallet />, onClick: () => setDetail(a.id) }, { label: 'Open account', icon: <ArrowRight />, onClick: () => navigate(`/accounts/${a.id}`) }]}
          empty={<EmptyState title="No accounts match these filters" body="Widen the date range or clear a filter to see accounts." />} columns={[
          { key: 'account', header: 'Account', mobile: 'title', sortable: true, value: (a) => `${a.name} ${a.bank} ${a.currency}`, cell: (a) => <div className="min-w-0"><Link className="font-medium text-ink hover:underline" to={`/accounts/${a.id}`} onClick={(e) => e.stopPropagation()}>{a.name}</Link><div className="text-[12px] text-muted">{a.bank} · {a.currency}</div></div> },
          { key: 'bank', header: 'Bank', filterable: true, mobile: 'hidden', value: (a) => a.bank, cell: (a) => a.bank },
          { key: 'currency', header: 'Currency', filterable: true, mobile: 'hidden', value: (a) => a.currency, cell: (a) => a.currency },
          { key: 'balance', header: 'Verified balance', type: 'money', align: 'right', mobile: 'meta', sortable: true, value: (a) => a.balance === null ? null : Number(a.balance), cell: (a) => <Money value={a.balance} currency={a.currency} className="font-medium" /> },
          { key: 'type', header: 'Balance type', filterable: true, value: balanceTypeLabel, cell: (a) => <span className="text-[13px]">{balanceTypeLabel(a)}</span> },
          { key: 'date', header: 'Balance date', type: 'date', sortable: true, value: (a) => a.balance_date ?? '', cell: (a) => <span className="text-[13px]">{a.balance_date ? dateTime(a.balance_date) : 'Not available'}</span> },
          { key: 'sync', header: 'Last sync', type: 'date', sortable: true, value: (a) => a.last_sync ?? '', cell: (a) => <span className="text-[13px]">{a.last_sync ? dateTime(a.last_sync) : 'Never'}</span> },
          { key: 'status', header: 'Status', type: 'status', filterable: true, value: (a) => a.connection_status, cell: (a) => <StatusBadge status={a.connection_status} /> },
        ]} /></Card>
      {selected && <Card><CardHeader title={`Balance details · ${selected.name}`} action={<Button variant="ghost" size="sm" onClick={() => setDetail(null)}>Close</Button>} />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[['Latest', <Money key="l" value={selected.balance} currency={selected.currency} />], ['Previous within range', <Money key="p" value={previous?.amount ?? null} currency={selected.currency} />],
            ['Change', <Money key="c" value={previous && selected.balance ? String(Number(selected.balance)-Number(previous.amount)) : null} currency={selected.currency} signed />]].map(([label, v]) =>
            <div key={String(label)} className="rounded-lg bg-surface-2 p-3"><p className="text-[12px] text-muted">{label}</p><p className="mt-0.5 text-base font-semibold text-ink">{v}</p></div>)}
        </div>
        <p className="mt-3 text-xs text-muted">Source: {selected.balance_source ?? 'Not available'} · {selected.balance_date ?? 'No timestamp'}</p>
        <div className="mt-2 flex flex-wrap gap-4 text-[13px]">{selected.balance_source === 'statement' && selected.source_ref && <Link className="link" to={`/statements/${selected.source_ref}`}>Source statement</Link>}<Link className="link inline-flex items-center gap-1" to={`/transactions?account_id=${selected.id}`}>Related transactions <ArrowRight className="h-3.5 w-3.5" /></Link></div></Card>}
      {mode === 'analytics' && facts.metrics.map((m) => <Card key={m.currency}><CardHeader title={`${m.currency} · ${m.transactions} transactions`} subtitle={`${facts.date_from} to ${facts.date_to}`} />
        <div className="grid grid-cols-1 xs:grid-cols-2 xl:grid-cols-4 gap-3">
          <MetricCard label="Credits" tone="olive" value={<Money value={m.credits} currency={m.currency} />} /><MetricCard label="Debits" value={<Money value={m.debits} currency={m.currency} />} />
          <MetricCard label="Net cash flow" tone={Number(m.net) >= 0 ? 'olive' : 'amber'} value={<Money value={m.net} currency={m.currency} signed />} /><MetricCard label="Average transaction" tone="slate" value={<Money value={m.average} currency={m.currency} />} />
          <MetricCard label="Transactions" tone="slate" value={m.transactions} /><MetricCard label="Reconciliation completion" tone="accent" value={m.reconciliation_rate === null ? 'Not available' : `${m.reconciliation_rate}%`} />
          <MetricCard label="Potential duplicates" tone={m.duplicates ? 'amber' : 'slate'} value={m.duplicates} /><MetricCard label="Authentication required" tone={facts.attention.authentication_required ? 'amber' : 'slate'} value={facts.attention.authentication_required} />
        </div></Card>)}
      {!facts.metrics.length && mode === 'analytics' && <Card><EmptyState title="No transactions for the selected dates and filters" body="Try a wider date range or clear the transaction type filter." /></Card>}
      {[...new Set([...facts.history.map((h) => h.currency), ...facts.metrics.map((m) => m.currency)])].map((ccy) => {
        const values = facts.history.filter((h) => h.currency === ccy);
        const ids = [...new Set(values.map((h) => h.account_id))];
        const plot = values.map((h) => ({ at: h.at, [h.account_id]: Number(h.amount) }));
        return <div key={ccy} className="space-y-4">
          <SectionHeader title={ccy} subtitle="Balance history, movement and distribution for this currency" className="pt-2" />
          <Card className="min-w-0"><CardHeader title={`${ccy} balance history & account comparison`} subtitle="Recorded points only; source dates and balance types can differ." />
            {values.length ? <SeriesLines data={plot} x="at" currency={ccy} xFormatter={(v) => v.slice(0,10)} series={ids.map((id) => ({ key: id, name: facts.accounts.find((a) => a.id === id)?.name ?? id }))} /> : <ChartEmpty text="No saved history in this range." />}</Card>
          {mode === 'analytics' && <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Bars title={`${ccy} income vs expenses`} currency={ccy} x="period" keys={['Credits','Debits']} data={facts.metrics.filter((r) => r.currency === ccy).map((r) => ({ period: `${facts.date_from} to ${facts.date_to}`, Credits: Number(r.credits), Debits: Number(r.debits) }))} />
            <Bars title={`${ccy} monthly credits & debits`} currency={ccy} x="month" keys={['Credits','Debits']} data={facts.monthly.filter((r) => r.currency === ccy).map((r) => ({ month: r.month, Credits: Number(r.credits), Debits: Number(r.debits) }))} />
            <Bars title={`${ccy} cash flow trend`} subtitle="Daily net movement" currency={ccy} x="date" keys={['Net']} xFormatter={shortDay} data={facts.daily.filter((r) => r.currency === ccy).map((r) => ({ date: r.date, Net: Number(r.net) }))} />
            <Bars title={`${ccy} bank-wise balance distribution`} currency={ccy} x="bank" keys={['Balance']} data={Object.values(facts.accounts.filter((a) => a.currency === ccy && a.balance !== null).reduce<Record<string,{bank:string;Balance:number}>>((totals,a) => { const row = totals[a.bank_id] ?? {bank:a.bank,Balance:0}; row.Balance += Number(a.balance); totals[a.bank_id]=row; return totals; },{}))} />
            <Bars title={`${ccy} transaction category breakdown`} currency={ccy} x="category" keys={['Debits']} data={facts.categories.filter((r) => r.currency === ccy).map((r) => ({ category: r.category, Debits: Number(r.debits) }))} />
          </div>}
        </div>;
      })}
      {facts.history_truncated && <Notice tone="warning">History is limited to 20,000 snapshots. Narrow the date range for a complete comparison.</Notice>}
      {mode === 'analytics' && <><Bars title="Bank synchronisation results" subtitle="Jobs in the selected range by outcome" x="status" keys={['Jobs']} data={Object.entries(facts.jobs).map(([status,n]) => ({ status, Jobs: n }))} />
        <Card><CardHeader title="Grounded financial findings" icon={<Sparkles className="h-4 w-4" />} subtitle={`Database calculations for ${facts.date_from} to ${facts.date_to}. These are recorded facts, not AI-generated recommendations.`} />
          <ul className="divide-y divide-line">{facts.insights.map((i) => <li key={i.id} className="py-2.5 first:pt-0 text-sm"><p className="text-ink">{i.text}</p><p className="mt-0.5 text-xs text-muted">Evidence: {i.source}</p></li>)}</ul>{!facts.insights.length && <p className="text-sm text-muted">Insufficient data for insights.</p>}
          {aiConfig.data?.configured && can('statements:write') ? <div className="mt-4 space-y-3 border-t border-line pt-4">
            <label className="flex items-start gap-2.5 text-[13px] text-ink"><span className="pt-0.5"><Checkbox label={`I authorise sending these aggregate facts to ${aiConfig.data.provider}`} checked={aiConsent && aiConsentScope === currentAiScope} onChange={(v)=>{setAiConsent(v);setAiConsentScope(currentAiScope);}} /></span>I authorise sending these aggregate facts to {aiConfig.data.provider} ({aiConfig.data.model}) to prioritise findings for this date range.</label>
            <Button variant="secondary" icon={<Sparkles className="h-4 w-4" />} disabled={!aiConsent || aiConsentScope !== currentAiScope || !facts.insights.length} loading={ai.isPending} onClick={()=>ai.mutate(JSON.stringify(filters))}>Prioritise these insights with AI</Button>
            {ai.error && <Notice tone="danger">{errorText(ai.error)}</Notice>}
            {ai.data && ai.data.scope === JSON.stringify(filters) && <div className="rounded-lg border border-line bg-surface-2/60 p-3"><p className="text-xs text-muted">{ai.data.method}</p>{ai.data.insights.map((i)=><p key={i.id} className="mt-2 text-sm text-ink">{i.text} <span className="text-xs text-muted">({i.source})</span></p>)}</div>}
          </div> : <p className="mt-4 text-xs text-muted">AI prioritisation requires an enabled provider in Transactions → AI Statement Intelligence. Recorded findings above do not use external AI.</p>}
        </Card></>}
    </>}
  </div>;
}
