import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, Legend } from 'recharts';
import { Card, CardHeader, Field, Input, Select } from '@/components/ui/primitives';
import { Notice, StatCard } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { accountsApi } from '@/services/api';
import { request } from '@/services/http';
import { Money } from '@/components/Money';
import { isoDate } from '@/utils/format';
import { Button } from '@/components/ui/primitives';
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
const colours = ['#2563eb','#059669','#d97706','#7c3aed','#dc2626','#0891b2'];

function Bars({ title, data, x, keys }: { title: string; data: Record<string, string | number>[]; x: string; keys: string[] }) {
  return <Card><CardHeader title={title} />{data.length ? <div className="h-64 min-w-0"><ResponsiveContainer width="100%" height="100%"><BarChart data={data}><XAxis dataKey={x} tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 10 }} /><Tooltip /><Legend />{keys.map((k,i) => <Bar key={k} dataKey={k} fill={colours[i % colours.length]} />)}</BarChart></ResponsiveContainer></div> : <p className="py-12 text-center text-sm text-muted">No matching records available.</p>}</Card>;
}

export function FinancialWorkbench({ mode }: { mode: 'balances' | 'analytics' }) {
  const [params] = useSearchParams();
  const can = useAuth((s) => s.can);
  const [aiConsent, setAiConsent] = useState(false);
  const [aiConsentScope, setAiConsentScope] = useState('');
  const [from, setFrom] = useState(isoDate(new Date(Date.now()-89*86400000))); const [to, setTo] = useState(isoDate(new Date()));
  const [country, setCountry] = useState(''); const [bank, setBank] = useState(''); const [currency, setCurrency] = useState(''); const [account, setAccount] = useState(params.get('account_id') ?? ''); const [direction, setDirection] = useState('');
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
  return <div className="space-y-4"><Card><CardHeader title={mode === 'balances' ? 'Your banks, balances & history' : 'Financial dashboard'} subtitle="Figures stay in their original currency. No missing historical points or conversion rates are invented." />
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
      <Field label="From date"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field><Field label="To date"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      <Field label="Country"><Select value={country} onChange={(e) => setCountry(e.target.value)}><option value="">All countries</option>{[...new Set(accounts.data?.map((a) => a.country_code) ?? [])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
      <Field label="Bank"><Select value={bank} onChange={(e) => setBank(e.target.value)}><option value="">All banks</option>{[...new Map((accounts.data ?? []).map((a) => [a.institution.id, a.institution])).values()].map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
      <Field label="Account"><Select value={account} onChange={(e) => setAccount(e.target.value)}><option value="">All accounts</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.nickname}</option>)}</Select></Field>
      <Field label="Currency"><Select value={currency} onChange={(e) => { setCurrency(e.target.value); setCompare([]); }}><option value="">Separate view per currency</option>{[...new Set(accounts.data?.map((a) => a.currency) ?? [])].map((c) => <option key={c}>{c}</option>)}</Select></Field>
      {mode === 'analytics' && <Field label="Transaction type"><Select value={direction} onChange={(e) => setDirection(e.target.value)}><option value="">All movements</option><option value="credit">Credits</option><option value="debit">Debits</option></Select></Field>}
    </div>
    <details open className="mt-4"><summary className="cursor-pointer text-sm font-medium">Choose accounts for this view</summary><p className="mt-2 text-xs text-muted">Charts are separated by currency. Only saved snapshots are plotted; gaps are not filled.</p><div className="flex flex-wrap gap-3 mt-3">{accounts.data?.filter((a) => (!currency || a.currency === currency) && (!country || a.country_code === country) && (!bank || a.institution.id === bank)).map((a) => <label key={a.id} className="text-sm flex gap-2 items-center"><input type="checkbox" checked={compare.includes(a.id)} onChange={(e) => {setAccount('');setCompare(e.target.checked ? [...compare,a.id] : compare.filter((id) => id !== a.id));}} />{a.institution.name} ? {a.nickname} ? {a.account_number_masked} ? {a.country_code} ({a.currency})</label>)}</div></details>
  </Card>
  {data.error && <Notice tone="danger">{data.error.message}</Notice>}{!facts && !data.error && <Card>Loading actual financial records…</Card>}
  {facts && <>
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3"><StatCard label="Bank accounts" value={facts.accounts.length} /><StatCard label="Verified balance available" value={facts.accounts.filter((a) => a.balance !== null).length} /><StatCard label="Balance sync required" value={facts.attention.missing_verified_balance} /><StatCard label="Statements needing review" value={facts.attention.statements_requiring_review} /></div>
    <Card><CardHeader title="Verified totals by currency" subtitle={`Latest eligible source for each account as of ${facts.date_to}. Statement closing values remain historical.`} /><div className="flex flex-wrap gap-6">{Object.entries(facts.balance_totals).map(([c,v]) => <div key={c}><p className="text-xs text-muted">{c}</p><Money value={v} currency={c} className="text-xl font-semibold" /></div>)}{!Object.keys(facts.balance_totals).length && <p className="text-sm text-muted">No verified balance records available.</p>}</div></Card>
    <Card padded={false}><DataTable rows={facts.accounts} rowKey={(a) => a.id} onRowClick={(a) => setDetail(a.id)} columns={[
      { key: 'bank', header: 'Bank', cell: (a) => a.bank }, { key: 'account', header: 'Account', cell: (a) => <Link className="link" to={`/accounts/${a.id}`}>{a.name}</Link> },
      { key: 'currency', header: 'Currency', cell: (a) => a.currency }, { key: 'balance', header: 'Verified balance', cell: (a) => <Money value={a.balance} currency={a.currency} /> },
      { key: 'type', header: 'Balance type', cell: (a) => a.balance_type === 'statement_closing' ? 'Statement Closing Balance' : a.balance_source === 'browser' ? 'Bank page observation' : a.balance ? 'Bank-Reported Balance' : 'No data available' },
      { key: 'date', header: 'Balance date', cell: (a) => a.balance_date ? new Date(a.balance_date).toLocaleString('en-GB') : 'Not available' },
      { key: 'sync', header: 'Last sync', cell: (a) => a.last_sync ? new Date(a.last_sync).toLocaleString('en-GB') : 'Never' },
      { key: 'status', header: 'Status', cell: (a) => a.connection_status.replaceAll('_',' ') },
    ]} /></Card>
    {selected && <Card><CardHeader title={`Balance details · ${selected.name}`} /><div className="grid sm:grid-cols-3 gap-4 text-sm"><p>Latest: <Money value={selected.balance} currency={selected.currency} /></p><p>Previous within range: <Money value={previous?.amount ?? null} currency={selected.currency} /></p><p>Change: <Money value={previous && selected.balance ? String(Number(selected.balance)-Number(previous.amount)) : null} currency={selected.currency} /></p></div><p className="mt-3 text-xs text-muted">Source: {selected.balance_source ?? 'Not available'} · {selected.balance_date ?? 'No timestamp'}</p>{selected.balance_source === 'statement' && selected.source_ref && <Link className="link" to={`/statements/${selected.source_ref}`}>Source statement</Link>}<Link className="link ml-4" to={`/transactions?account_id=${selected.id}`}>Related transactions</Link></Card>}
    {mode === 'analytics' && facts.metrics.map((m) => <Card key={m.currency}><CardHeader title={`${m.currency} · ${facts.date_from} to ${facts.date_to}`} /><div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">{[['Credits',m.credits],['Debits',m.debits],['Net cash flow',m.net],['Average transaction',m.average]].map(([label,v]) => <StatCard key={label} label={label} value={<Money value={v} currency={m.currency} />} />)}<StatCard label="Transactions" value={m.transactions} /><StatCard label="Reconciliation completion" value={m.reconciliation_rate === null ? 'Not available' : `${m.reconciliation_rate}%`} /><StatCard label="Potential duplicates" value={m.duplicates} /><StatCard label="Authentication required" value={facts.attention.authentication_required} /></div></Card>)}
    {!facts.metrics.length && mode === 'analytics' && <Card>No transactions available for the selected dates and filters.</Card>}
    {[...new Set([...facts.history.map((h) => h.currency), ...facts.metrics.map((m) => m.currency)])].map((ccy) => {
      const values = facts.history.filter((h) => h.currency === ccy);
      const ids = [...new Set(values.map((h) => h.account_id))];
      const plot = values.map((h) => ({ at: h.at, [h.account_id]: Number(h.amount) }));
      return <div key={ccy} className="space-y-4"><Card><CardHeader title={`${ccy} balance history & account comparison`} subtitle="Recorded points only; source dates and balance types can differ." />{values.length ? <div className="h-72 min-w-0"><ResponsiveContainer width="100%" height="100%"><LineChart data={plot}><XAxis dataKey="at" tickFormatter={(v: string) => v.slice(0,10)} tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 10 }} /><Tooltip /><Legend />{ids.map((id,i) => <Line key={id} dataKey={id} name={facts.accounts.find((a) => a.id === id)?.name ?? id} stroke={colours[i%colours.length]} connectNulls={false} dot isAnimationActive={false} />)}</LineChart></ResponsiveContainer></div> : <p className="text-sm text-muted">No saved history in this range.</p>}</Card>
        {mode === 'analytics' && <div className="grid xl:grid-cols-2 gap-4">
          <Bars title={`${ccy} income vs expenses`} x="period" keys={['Credits','Debits']} data={facts.metrics.filter((r) => r.currency === ccy).map((r) => ({ period: `${facts.date_from} to ${facts.date_to}`, Credits: Number(r.credits), Debits: Number(r.debits) }))} />
          <Bars title={`${ccy} monthly credits & debits`} x="month" keys={['Credits','Debits']} data={facts.monthly.filter((r) => r.currency === ccy).map((r) => ({ month: r.month, Credits: Number(r.credits), Debits: Number(r.debits) }))} />
          <Bars title={`${ccy} cash flow trend`} x="date" keys={['Net']} data={facts.daily.filter((r) => r.currency === ccy).map((r) => ({ date: r.date, Net: Number(r.net) }))} />
          <Bars title={`${ccy} bank-wise balance distribution`} x="bank" keys={['Balance']} data={Object.values(facts.accounts.filter((a) => a.currency === ccy && a.balance !== null).reduce<Record<string,{bank:string;Balance:number}>>((totals,a) => { const row = totals[a.bank_id] ?? {bank:a.bank,Balance:0}; row.Balance += Number(a.balance); totals[a.bank_id]=row; return totals; },{}))} />
          <Bars title={`${ccy} transaction category breakdown`} x="category" keys={['Debits']} data={facts.categories.filter((r) => r.currency === ccy).map((r) => ({ category: r.category, Debits: Number(r.debits) }))} />
        </div>}
      </div>;
    })}
    {facts.history_truncated && <Notice tone="warning">History is limited to 20,000 snapshots. Narrow the date range for a complete comparison.</Notice>}
    {mode === 'analytics' && <><Bars title="Bank synchronisation results" x="status" keys={['Jobs']} data={Object.entries(facts.jobs).map(([status,n]) => ({ status, Jobs: n }))} />
      <Card><CardHeader title="Grounded financial findings" subtitle={`Database calculations for ${facts.date_from} to ${facts.date_to}. These are recorded facts, not AI-generated recommendations.`} /><ul className="space-y-3">{facts.insights.map((i) => <li key={i.id} className="text-sm"><p>{i.text}</p><p className="text-xs text-muted">Evidence: {i.source}</p></li>)}</ul>{!facts.insights.length && <p className="text-sm text-muted">Insufficient data for insights.</p>}
        {aiConfig.data?.configured && can('statements:write') ? <div className="mt-4 space-y-3 border-t border-line pt-4"><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={aiConsent && aiConsentScope === currentAiScope} onChange={(e)=>{setAiConsent(e.target.checked);setAiConsentScope(currentAiScope);}} />I authorise sending these aggregate facts to {aiConfig.data.provider} ({aiConfig.data.model}) to prioritise findings for this date range.</label><Button disabled={!aiConsent || aiConsentScope !== currentAiScope || !facts.insights.length} loading={ai.isPending} onClick={()=>ai.mutate(JSON.stringify(filters))}>Prioritise these insights with AI</Button>{ai.error && <Notice tone="danger">{errorText(ai.error)}</Notice>}{ai.data && ai.data.scope === JSON.stringify(filters) && <div><p className="text-xs text-muted">{ai.data.method}</p>{ai.data.insights.map((i)=><p key={i.id} className="mt-2 text-sm">{i.text} <span className="text-xs text-muted">({i.source})</span></p>)}</div>}</div> : <p className="mt-4 text-xs text-muted">AI prioritisation requires an enabled provider in Transactions → AI Statement Intelligence. Recorded findings above do not use external AI.</p>}
      </Card></>}
  </>}
  </div>;
}
