/* featureos:table-standard-format1@1.8.2 */
import { FinancialWorkbench } from '@/features/analytics/FinancialWorkbench';
import { MetricCard, Notice, PageHeader, Tabs } from '@/components/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Building2, Clock, Plus, Target, Wallet } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, Checkbox, DemoBadge, Field, Input, Select } from '@/components/ui/primitives';
import { TableExport, useTableSelection } from '@/components/ui/TableExport';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { EmptyState } from '@/components/ui/States';
import { Money } from '@/components/Money';
import { errorText, useAction } from '@/hooks/useMutationToast';
import { balancesApi, type AccountBalances } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { date, dateTime, isoDate } from '@/utils/format';
import { BALANCE_LABELS } from '@/utils/status';

const TYPES = ['available', 'ledger', 'current', 'statement_closing', 'statement_opening'] as const;

function Cell({ row, type }: { row: AccountBalances; type: string }) {
  const b = row.balances[type];
  if (!b) return <span className="text-muted text-[13px]">Not reported</span>;
  return (
    <div className="text-right">
      <Money value={b.amount} currency={b.currency} className="font-medium text-ink" />
      <div className="text-[11px] text-muted" title={dateTime(b.as_of)}>{dateTime(b.as_of)} · {b.source}</div>
      <div className="text-[10.5px] uppercase tracking-wide text-muted">{(b.verification_status??'unverified').replaceAll('_',' ')}</div>
      {b.source==='statement'&&b.source_ref&&<Link className="link text-xs" to={`/statements/${b.source_ref}`}>Source statement</Link>}
    </div>
  );
}

function AddRate({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState({ base_currency: 'USD', quote_currency: 'GBP', rate: '', rate_date: isoDate(new Date()), source: 'manual' });
  const add = useAction(() => balancesApi.addRate(f), { success: 'Exchange rate recorded', invalidate: [['rates'], ['analytics']], onSuccess: onClose });
  const submit = (e: FormEvent) => { e.preventDefault(); add.mutate(undefined); };
  return (
    <Modal open={open} onClose={onClose} title="Record exchange rate" description="1 unit of the base currency = rate × quote currency. Rates are dated and never applied silently."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form="rate" loading={add.isPending}
        disabled={!(Number(f.rate) > 0)}>Save rate</Button></>}>
      <form id="rate" onSubmit={submit} className="grid grid-cols-1 xs:grid-cols-2 gap-4">
        {add.error && <div className="xs:col-span-2"><Notice tone="danger">{errorText(add.error)}</Notice></div>}
        <Field label="Base currency" htmlFor="r-b"><Input id="r-b" maxLength={3} value={f.base_currency} onChange={(e) => setF({ ...f, base_currency: e.target.value.toUpperCase() })} /></Field>
        <Field label="Quote currency" htmlFor="r-q"><Input id="r-q" maxLength={3} value={f.quote_currency} onChange={(e) => setF({ ...f, quote_currency: e.target.value.toUpperCase() })} /></Field>
        <Field label="Rate" htmlFor="r-r"><Input id="r-r" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
        <Field label="Rate date" htmlFor="r-d"><Input id="r-d" type="date" value={f.rate_date} onChange={(e) => setF({ ...f, rate_date: e.target.value })} /></Field>
        <div className="xs:col-span-2"><Field label="Source" htmlFor="r-s"><Input id="r-s" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field></div>
      </form>
    </Modal>
  );
}

const STEPS = [
  ['Capture', 'A bank-page check or parsed statement records a dated balance. The balance type and source remain separate.'],
  ['Compare', 'The latest verified eligible snapshot is compared with that account’s minimum target, in its original currency.'],
  ['Deliver', 'If email is enabled, a real balance report is queued to the account’s recipients.'],
];

function DetailedBalanceTypes() {
  const can = useAuth((s) => s.can);
  const [account,setAccount]=useState('');
  const [includeDemo,setIncludeDemo]=useState(false);
  const [archived,setArchived]=useState(false);
  const [rateModal, setRateModal] = useState(false);
  const list = useQuery({ queryKey: ['balances',includeDemo,archived], queryFn: () => balancesApi.latest(includeDemo,archived), refetchInterval: 60_000 });
  const rates = useQuery({ queryKey: ['rates'], queryFn: balancesApi.rates });

  const rows=list.data?.filter(r=>!account||r.account_id===account);
  const tableRows=rows?.map(r=>({...r,id:r.account_id}));
  const selection=useTableSelection(JSON.stringify([account,includeDemo,archived]),tableRows);
  const selectedBalance=(r:AccountBalances)=>Object.values(r.balances).find(b=>b?.id===r.monitoring?.selected_balance_id);
  const stale=rows?.filter(r=>{const b=selectedBalance(r);return b&&Date.now()-new Date(b.as_of).getTime()>86400000;}).length??0;
  const cols: Column<AccountBalances>[] = [
    { key: 'acc', header: 'Account', type: 'text', mobile: 'title', hideable: false, pin: 'left', fill: true, sortable: true, value: (r) => `${r.account_name} ${r.institution} ${r.currency}`, cell: (r) => <div className="min-w-0"><div className="flex items-center gap-2">
      <Link to={`/accounts/${r.account_id}`} className="font-medium text-ink hover:underline truncate">{r.account_name}</Link><DemoBadge show={r.is_demo} /></div>
      <div className="text-[12px] text-muted">{r.institution} · {r.currency}</div></div> },
    {key:'ccy',header:'Currency',type:'text',filterable:true,value:r=>r.currency,cell:r=><span className="text-[13px]">{r.currency}</span>},
    {key:'target',header:'Minimum target',type:'money',align:'right',sortable:true,value:r=>r.monitoring?.target??'',cell:r=><Money value={r.monitoring?.target} currency={r.currency} />},
    {key:'comparison',header:'Target check',type:'status',filterable:true,value:r=>r.monitoring?.below_target===true?'Below target':r.monitoring?.below_target===false?'Target met':r.monitoring?.target?'Verified balance needed':'Set a target',cell:r=><div><Badge dot tone={r.monitoring?.below_target===true?'warning':r.monitoring?.below_target===false?'success':'neutral'}>{r.monitoring?.below_target===true?'Below target':r.monitoring?.below_target===false?'Target met':r.monitoring?.target?'Verified balance needed':'Set a target'}</Badge>{selectedBalance(r)&&<p className="mt-1 text-xs text-muted">{selectedBalance(r)!.balance_type.replaceAll('_',' ')} · {dateTime(selectedBalance(r)!.as_of)}</p>}<Link className="link block mt-1 text-xs" to={`/accounts/${r.account_id}#smtp`}>Target &amp; email setup</Link></div>},
    ...TYPES.map((t): Column<AccountBalances> => ({ key: t, header: BALANCE_LABELS[t], type: 'money', align: 'right', sortable: true, value: (r) => r.balances[t]?.amount ?? '', cell: (r) => <Cell row={r} type={t} /> })),
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Balance types & exchange rates" subtitle="Available, ledger and provider-current balances are shown separately from statement balances. A statement closing balance is historical — never a live balance." />
        <ol className="grid gap-3 sm:grid-cols-3">
          {STEPS.map(([title, body], i) => <li key={title} className="flex gap-3 rounded-lg border border-line bg-surface-2/60 p-3.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-700 text-[11px] font-semibold text-white dark:bg-brand-500">{i + 1}</span>
            <div className="min-w-0"><p className="text-sm font-medium text-ink">{title}</p><p className="mt-0.5 text-[13px] text-muted leading-relaxed">{body}{i === 2 && <> <Link className="link" to="/audit-logs#mail-activity">Check setup and delivery history</Link>.</>}</p></div>
          </li>)}
        </ol>
      </Card>
      <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard label="Accounts in view" value={rows?.length??'...'} icon={<Wallet />} loading={list.isLoading} />
        <MetricCard label="Below target" value={rows?.filter(r=>r.monitoring?.below_target===true).length??'...'} tone="amber" icon={<AlertTriangle />} loading={list.isLoading} />
        <MetricCard label="Targets not set" value={rows?.filter(r=>r.monitoring?.target==null).length??'...'} tone="accent" icon={<Target />} loading={list.isLoading} />
        <MetricCard label="Checks older than 24 hours" value={stale} sub="Historical, not a fresh bank reading" tone="slate" icon={<Clock />} loading={list.isLoading} />
      </div>
      <Notice tone="info">Balances stay in their original currency here. Consolidated totals on the dashboard use the dated exchange rates listed below; currencies without a rate are excluded, not guessed.</Notice>
      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-line p-3 sm:flex-row sm:items-center">
          <Select className="w-full sm:w-72" aria-label="Balance account" value={account} onChange={e=>setAccount(e.target.value)}><option value="">All accounts</option>{list.data?.map(r=><option key={r.account_id} value={r.account_id}>{r.account_name}</option>)}</Select>
          <label className="flex items-center gap-2 text-[13px] text-ink"><Checkbox label="Include demo accounts" checked={includeDemo} onChange={v=>{setIncludeDemo(v);setAccount('');}} />Include demo accounts</label>
        </div>
        <TableExport archived={archived} onArchiveViewChange={v=>{setArchived(v);setAccount('');}} resource="balances" filters={{account_id:account,include_demo:includeDemo,archived}} total={rows?.length??0} selection={selection} />
        <DataTable selectable selected={selection.tableSelected} onSelect={selection.onSelect} columns={cols} rows={rows} rowKey={(r) => r.account_id} loading={list.isLoading} error={list.error} ariaLabel="Balance types"
          toolbar={{ search: { placeholder: 'Search accounts' }, exportName: 'balances-by-type' }} pageSize={20}
          empty={<EmptyState icon={<Building2 className="h-6 w-6" />} title="No balances yet" body="Balances appear after a provider sync or statement import." />} />
      </Card>
      <Card padded={false}>
        <div className="p-5 pb-2"><CardHeader className="mb-0" title="Exchange rates" subtitle="Used for consolidated reporting only"
          action={can('settings:manage') && <Button size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setRateModal(true)}>Add rate</Button>} /></div>
        <DataTable rows={rates.data} rowKey={(r) => r.id} loading={rates.isLoading} empty={<EmptyState title="No exchange rates recorded" />} ariaLabel="Exchange rates"
          toolbar={{ search: { placeholder: 'Search currency pairs' }, exportName: 'exchange-rates' }} pageSize={20} columns={[
          { key: 'pair', header: 'Pair', type: 'text', mobile: 'title', hideable: false, fill: true, sortable: true, value: (r) => `${r.base_currency} → ${r.quote_currency}`, cell: (r) => <span className="font-medium">{r.base_currency} → {r.quote_currency}</span> },
          { key: 'rate', header: 'Rate', type: 'number', align: 'right', mobile: 'meta', sortable: true, value: (r) => Number(r.rate), cell: (r) => <span className="num">{Number(r.rate).toFixed(6)}</span> },
          { key: 'date', header: 'Rate date', type: 'date', sortable: true, value: (r) => r.rate_date, cell: (r) => date(r.rate_date) },
          { key: 'src', header: 'Source', type: 'badge', filterable: true, value: (r) => r.source, cell: (r) => <Badge>{r.source}</Badge> },
        ]} />
      </Card>
      <AddRate open={rateModal} onClose={() => setRateModal(false)} />
    </div>
  );
}

export default function Balances() {
 const [tab,setTab]=useState('overview');
 return <><PageHeader title="Balances" subtitle="Compare your accounts with dated, verified evidence. Each currency stays separate." />
  <Tabs value={tab} onChange={setTab} tabs={[{value:'overview',label:'Bank balances & comparison'},{value:'sources',label:'Balance types & exchange rates'}]} />
  <div className="mt-5">{tab === 'overview' ? <FinancialWorkbench mode="balances" /> : <DetailedBalanceTypes />}</div></>;
}
