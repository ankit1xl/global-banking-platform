/* featureos:table-standard-format1@1.8.2 */
import { StatementIntelligence } from '@/features/statements/StatementIntelligence';
import Reconciliation from '@/pages/Reconciliation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Download, Eye, FileSpreadsheet, FileText, Tags, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, DemoBadge, Field, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { TableExport, useTableSelection } from '@/components/ui/TableExport';
import { DataTable, Pagination, TableToolbar, type Column } from '@/components/ui/DataTable';
import { ActionMenu } from '@/components/ui/Menu';
import { Modal } from '@/components/ui/Modal';
import { KeyValue, Notice, PageHeader, Tabs } from '@/components/ui/layout';
import { EmptyState, TableSkeleton } from '@/components/ui/States';
import { DebitCredit, Money } from '@/components/Money';
import { useDebounce } from '@/hooks/useDebounce';
import { useAction } from '@/hooks/useMutationToast';
import { accountsApi, statementsApi, transactionsApi } from '@/services/api';
import { download, request } from '@/services/http';
import { useAuth } from '@/stores/auth';
import type { Transaction } from '@/types/api';
import { date } from '@/utils/format';

const FILTER_KEYS = ['account_id', 'date_from', 'date_to', 'direction', 'status', 'category_id', 'min_amount', 'max_amount', 'duplicate_suspect', 'currency', 'source', 'bank_id', 'verification', 'country'];

function TxDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ['tx', id], queryFn: () => transactionsApi.get(id!), enabled: !!id });
  const t = q.data;
  const can = useAuth((s) => s.can);
  const [decision, setDecision] = useState('legitimate_repeat'); const [reason, setReason] = useState('');
  const review = useAction(() => request(`/transactions/${id}/duplicate-review`, {method:'POST',body:{decision,reason}}), {success:'Duplicate review recorded; original transaction retained',invalidate:[['transactions'],['tx',id]]});
  return (
    <Modal open={!!id} onClose={onClose} size="lg" title="Transaction" description="Bank-reported values are immutable; workflow fields (category, reconciliation) are tracked separately.">
      {!t ? <TableSkeleton rows={4} /> : (
        <div className="space-y-5">
          <div className="flex items-start justify-between gap-4 rounded-xl border border-line bg-surface-2/60 p-4">
            <div className="min-w-0"><p className="text-[15px] font-semibold text-ink break-words">{t.description}</p>
              <p className="mt-0.5 text-[13px] text-muted">{t.bank_name} · {t.account_name}</p>
              <div className="mt-2 flex flex-wrap gap-1.5"><StatusBadge status={t.reconciliation_status} /><DemoBadge show={t.is_demo} />{t.duplicate_suspect && <Badge tone="warning">Possible duplicate</Badge>}</div></div>
            <div className="text-right shrink-0"><div className="text-lg font-semibold"><DebitCredit debit={t.debit} credit={t.credit} currency={t.currency} /></div><p className="text-[12px] text-muted">{date(t.booking_date)}</p></div>
          </div>
          <KeyValue cols={3} items={[
            { label: 'Booking date', value: date(t.booking_date) }, { label: 'Value date', value: date(t.value_date) },
            { label: 'Reference', value: t.reference ?? '—' }, { label: 'Running balance', value: <Money value={t.running_balance} currency={t.currency} /> },
            { label: 'Category', value: t.category?.name ?? 'Uncategorised' }, { label: 'Reconciliation', value: <StatusBadge status={t.reconciliation_status} /> },
            { label: 'Source', value: t.source }, { label: 'Provider ID', value: t.provider_transaction_id ?? '—' },
            { label: 'Duplicate suspect', value: t.duplicate_suspect ? 'Yes — review' : 'No' },
          ]} />
          {can('transactions:write') && <form className="space-y-3 rounded-xl border border-line p-4" onSubmit={(e)=>{e.preventDefault();review.mutate(undefined);}}><p className="font-medium text-sm">Duplicate review</p><Select aria-label="Duplicate decision" value={decision} onChange={(e)=>setDecision(e.target.value)}><option value="legitimate_repeat">Legitimate repeat ? clear warning</option><option value="duplicate_confirmed">Confirmed duplicate ? retain evidence</option><option value="needs_review">Needs further review</option></Select><Input required minLength={3} aria-label="Duplicate review reason" placeholder="Reason for your decision" value={reason} onChange={(e)=>setReason(e.target.value)} /><Button type="submit" loading={review.isPending}>Save review decision</Button></form>}
          {!!(t as Transaction & {merged_sources?:unknown[]}).merged_sources?.length && <div><p className="label">Automatically merged import sources</p><pre className="rounded-xl bg-surface-2 p-3 text-xs overflow-auto">{JSON.stringify((t as Transaction & {merged_sources?:unknown[]}).merged_sources,null,2)}</pre></div>}
          <details className="group"><summary className="label cursor-pointer select-none">Original extracted values</summary>
            <pre className="mt-2 rounded-xl bg-surface-2 p-3 text-[12px] font-mono overflow-x-auto">{JSON.stringify(t.raw_data, null, 2)}</pre></details>
          <p className="text-[11px] text-muted font-mono break-all">Fingerprint {t.fingerprint}</p>
        </div>
      )}
    </Modal>
  );
}

export default function Transactions() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab') ?? 'all';
  const [q, setQ] = useState(params.get('q') ?? '');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [archived,setArchived]=useState(false);
  const [sort, setSort] = useState<{ key: string; order: 'asc' | 'desc' }>({ key: 'date', order: 'desc' });
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(['source', 'verification']));
  const [catModal, setCatModal] = useState(false);
  const [catId, setCatId] = useState('');
  const [detail, setDetail] = useState<string | null>(null);
  const can = useAuth((s) => s.can);
  const dq = useDebounce(q);
  const filters = useMemo(() => Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? undefined])), [params]);
  const activeCount = FILTER_KEYS.filter((k) => params.get(k)).length;
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const statements = useQuery({ queryKey: ['transaction-statements', filters.account_id],
    queryFn: () => statementsApi.list({ account_id: filters.account_id, page_size: 5 }), refetchInterval: 10000 });
  const cats = useQuery({ queryKey: ['categories'], queryFn: transactionsApi.categories });
  const list = useQuery({ queryKey: ['transactions', filters, dq, page, pageSize, sort,archived, tab], refetchInterval: 10000, placeholderData: (p) => p,
    queryFn: () => transactionsApi.list({ ...filters, ...(tab === 'duplicates' ? { duplicate_suspect: true } : {}), q: dq, page, page_size: pageSize,archived, sort: sort.key, order: sort.order }) });
  const bulk=useTableSelection(JSON.stringify({...filters,q:dq,archived}),list.data?.items);
  const selected=bulk.all?new Set<string>():bulk.selected;
  const setSelected=bulk.onSelect;
  const categorise = useAction(() => transactionsApi.categorise([...selected], catId || null), {
    success: (r) => `${r.updated} transaction(s) categorised`, invalidate: [['transactions']],
    onSuccess: () => { setCatModal(false); setSelected(new Set()); } });

  const setF = (k: string, v: string) => { if (v) params.set(k, v); else params.delete(k); setParams(params); setPage(1); };
  const exportQuery = (fmt: 'csv' | 'xlsx', onlySelected: boolean) => ({ fmt, ...filters, q: dq, archived,
    ids: onlySelected ? [...selected].join(',') : undefined });
  const banks = [...new Map((accounts.data??[]).map((a)=>[a.institution.id,a.institution])).values()];

  const cols: Column<Transaction>[] = [
    { key: 'date', header: 'Transaction date', type: 'date', sortable: true, mobile: 'field', width: 'w-[150px]', filterable: true, value: (t) => t.booking_date, cell: (t) => <div className="whitespace-nowrap text-[13px]"><time dateTime={t.booking_date} className="font-medium text-ink">{date(t.booking_date)}</time>
      {t.value_date && t.value_date !== t.booking_date && <div className="text-[11px] text-muted">Value date {date(t.value_date)}</div>}</div> },
    { key: 'description', header: 'Description', type: 'text', sortable: true, mobile: 'title', hideable: false, fill: true, value: (t) => `${t.description} ${t.bank_name} ${t.account_name}${t.reference ? ` ${t.reference}` : ''}`, cell: (t) => (
      <div className="min-w-0 max-w-[420px]"><div className="flex items-center gap-2"><span className="truncate font-medium text-ink">{t.description}</span>
        <DemoBadge show={t.is_demo} />{t.duplicate_suspect && <Badge tone="warning">Possible duplicate</Badge>}</div>
        <div className="text-[12px] text-muted truncate">{t.bank_name} · {t.account_name}{t.reference ? ` · ${t.reference}` : ''}</div></div>) },
    { key: 'amount', header: 'Amount', type: 'money', sortable: true, align: 'right', mobile: 'meta', hideable: false, value: (t) => t.credit && Number(t.credit) ? Number(t.credit) : -Number(t.debit ?? 0), cell: (t) => <span className="font-medium"><DebitCredit debit={t.debit} credit={t.credit} currency={t.currency} /></span> },
    { key: 'balance', header: 'Balance', type: 'money', align: 'right', value: (t) => t.running_balance ?? '', cell: (t) => <Money value={t.running_balance} currency={t.currency} className="text-muted" /> },
    { key: 'category', header: 'Category', type: 'badge', filterable: true, value: (t) => t.category?.name ?? 'Uncategorised', cell: (t) => t.category ? <span className="inline-flex items-center gap-1.5 text-[13px]">
      <span className="h-2 w-2 rounded-full" style={{ background: t.category.colour }} />{t.category.name}</span> : <span className="text-muted text-[13px]">—</span> },
    { key: 'source', header: 'Evidence', type: 'text', filterable: true, value: (t) => t.source, cell: (t) => t.statement_id ? <Link className="link text-[13px]" to={`/statements/${t.statement_id}`} onClick={(e) => e.stopPropagation()}>Statement &amp; screen</Link> : <span className="text-[13px] capitalize">{t.source}</span> },
    { key: 'verification', header: 'Verification', type: 'status', filterable: true, value: (t) => (t.verification_status ?? 'unverified').replaceAll('_', ' '), cell: (t) => <span className="text-[12.5px] text-muted capitalize">{(t.verification_status ?? 'unverified').replaceAll('_', ' ')}</span> },
    { key: 'recon', header: 'Reconciliation', type: 'status', filterable: true, value: (t) => t.reconciliation_status, cell: (t) => <StatusBadge status={t.reconciliation_status} /> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, label: 'Actions', type: 'actions', align: 'right', mobile: 'hidden', width: 'w-12', hideable: false, cell: (t) => <ActionMenu label={`Actions for ${t.description}`} items={[
      { label: 'View details', icon: <Eye />, onClick: () => setDetail(t.id) },
      ...(t.statement_id ? [{ label: 'Open source statement', icon: <FileText />, onClick: () => navigate(`/statements/${t.statement_id}`) }] : []),
    ]} /> },
  ];

  const data = list.data;
  const summary = data && <>
    <span><span className="num text-ink font-medium">{data.total.toLocaleString('en-GB')}</span> transactions</span>
    {!data.totals.mixed_currencies && data.items[0] ? <>
      <span className="ml-3">Credits <Money value={data.totals.credits} currency={data.items[0].currency} className="text-ink" /></span>
      <span className="ml-3">Debits <Money value={data.totals.debits} currency={data.items[0].currency} className="text-ink" /></span>
    </> : data.totals.mixed_currencies && <span className="ml-3">Totals hidden — multiple currencies in view</span>}
  </>;

  return (
    <>
      <PageHeader title="Transactions" subtitle="All bank-reported transactions across accounts. Search, filter, categorise and export."
        actions={<>
          <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => download('/transactions/export', exportQuery('csv', false), 'transactions.csv')}>CSV</Button>
          <Button variant="outline" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => download('/transactions/export', exportQuery('xlsx', false), 'transactions.xlsx')}>Excel</Button>
        </>} />
      <Notice className="mb-4">Exact transaction re-imports are merged automatically across statements and feeds. Original source references are retained. Different payments with the same amount stay separate for review.</Notice>
      <Tabs value={tab} onChange={(value) => { params.set('tab', value); setParams(params); setPage(1); }} tabs={[
        { value: 'all', label: 'All Transactions' }, { value: 'intelligence', label: 'AI Statement Intelligence' }, { value: 'reconciliation', label: 'Reconciliation' },
        { value: 'duplicates', label: 'Duplicate Transactions' }, { value: 'review', label: 'Review Required' },
      ]} />
      {tab === 'intelligence' && <StatementIntelligence />}
      {tab === 'review' && <StatementIntelligence reviewOnly />}
      {tab === 'reconciliation' && <div className="mt-4"><Reconciliation /></div>}
      <section hidden={!['all', 'duplicates'].includes(tab)} className="mt-4 space-y-4">
      {tab === 'duplicates' && <Notice tone="warning">Potential duplicates are retained for review. Equal amounts alone never justify deleting a bank transaction.</Notice>}
      {data?.total === 0 && !activeCount && !dq && <Card>
        <p className="font-medium">Transactions come from extracted bank rows</p>
        <p className="text-sm text-muted">A balance screenshot alone does not contain transaction history. Open the source statement below to unlock or review extraction. Exact repeated imports merge automatically; possible duplicates stay flagged for review.</p>
        {statements.data?.items.map((statement) => <div key={statement.id} className="mt-2 flex flex-wrap gap-3 text-sm">
          <Link className="link" to={`/statements/${statement.id}`}>Open statement ? {date(statement.period_start)} ? {date(statement.period_end)}</Link>
          <StatusBadge status={statement.processing_status} />
        </div>)}
        {!statements.data?.items.length && <Link className="link text-sm" to="/statements">Upload a bank statement</Link>}
      </Card>}
      <Card padded={false}>
        <TableToolbar search={q} onSearch={(v) => { setQ(v); setPage(1); }} searchPlaceholder="Search transactions"
          columns={cols} hiddenColumns={hidden} onHiddenColumns={setHidden} summary={summary}
          filters={<>
            <Select aria-label="Account" className="w-full sm:w-60" value={filters.account_id ?? ''} onChange={(e) => setF('account_id', e.target.value)}>
              <option value="">All accounts</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.institution.name} | {a.nickname} | {a.account_number_masked}</option>)}</Select>
            <Select aria-label="Sort transactions" className="w-full sm:w-48" value={`${sort.key}:${sort.order}`} onChange={e=>{const [key,order]=e.target.value.split(':');setSort({key,order:order as 'asc'|'desc'});setPage(1);}}><option value="date:desc">Date: newest first</option><option value="date:asc">Date: oldest first</option><option value="amount:desc">Amount: high to low</option><option value="amount:asc">Amount: low to high</option><option value="description:asc">Description A to Z</option></Select>
          </>}
          filterCount={activeCount} onClearFilters={() => { FILTER_KEYS.forEach((k) => params.delete(k)); setParams(params); setPage(1); }}
          actions={activeCount > 0 && <Button variant="ghost" size="sm" icon={<X className="h-4 w-4" />} onClick={() => { FILTER_KEYS.forEach((k) => params.delete(k)); setParams(params); setPage(1); }}>Clear filters</Button>}
          advanced={
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="From" htmlFor="f-from"><Input id="f-from" type="date" value={filters.date_from ?? ''} onChange={(e) => setF('date_from', e.target.value)} /></Field>
              <Field label="To" htmlFor="f-to"><Input id="f-to" type="date" value={filters.date_to ?? ''} onChange={(e) => setF('date_to', e.target.value)} /></Field>
              <Field label="Direction" htmlFor="f-dir"><Select id="f-dir" value={filters.direction ?? ''} onChange={(e) => setF('direction', e.target.value)}>
                <option value="">Both</option><option value="credit">Credits</option><option value="debit">Debits</option></Select></Field>
              <Field label="Reconciliation" htmlFor="f-st"><Select id="f-st" value={filters.status ?? ''} onChange={(e) => setF('status', e.target.value)}>
                <option value="">Any</option>{['unreconciled', 'matched', 'suggested', 'exception', 'manual'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</Select></Field>
              <Field label="Category" htmlFor="f-cat"><Select id="f-cat" value={filters.category_id ?? ''} onChange={(e) => setF('category_id', e.target.value)}>
                <option value="">Any</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
              <Field label="Country" htmlFor="f-country"><Select id="f-country" aria-label="Transaction country" value={filters.country ?? ''} onChange={e=>setF('country',e.target.value)}><option value="">All countries</option>{[...new Set(accounts.data?.map(a=>a.country_code)??[])].sort().map(c=><option key={c}>{c}</option>)}</Select></Field>
              <Field label="Bank" htmlFor="f-bank"><Select id="f-bank" aria-label="Transaction bank" value={filters.bank_id ?? ''} onChange={(e)=>setF('bank_id',e.target.value)}><option value="">All banks</option>{banks.map((i)=><option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
              <Field label="Currency" htmlFor="f-ccy"><Select id="f-ccy" aria-label="Transaction currency" value={filters.currency ?? ''} onChange={(e)=>setF('currency',e.target.value)}><option value="">All currencies (totals kept separate)</option>{[...new Set(accounts.data?.map((a)=>a.currency)??[])].map((c)=><option key={c}>{c}</option>)}</Select></Field>
              <Field label="Source" htmlFor="f-src"><Select id="f-src" aria-label="Transaction source" value={filters.source ?? ''} onChange={(e)=>setF('source',e.target.value)}><option value="">All sources</option><option value="provider">Bank provider</option><option value="statement">Statement</option></Select></Field>
              <Field label="Verification" htmlFor="f-ver"><Select id="f-ver" aria-label="Transaction verification" value={filters.verification ?? ''} onChange={(e)=>setF('verification',e.target.value)}><option value="">All verification states</option><option value="provider_reported">Bank reported</option><option value="statement_derived">Validated statement</option><option value="needs_review">Statement review required</option></Select></Field>
              <Field label="Min amount" htmlFor="f-min"><Input id="f-min" inputMode="decimal" value={filters.min_amount ?? ''} onChange={(e) => setF('min_amount', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
              <Field label="Max amount" htmlFor="f-max"><Input id="f-max" inputMode="decimal" value={filters.max_amount ?? ''} onChange={(e) => setF('max_amount', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
            </div>} />
        {data && <div className="lg:hidden border-b border-line px-4 py-2 text-[12.5px] text-muted">{summary}</div>}
        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/60 dark:bg-brand-900/20 px-4 py-2.5 text-sm animate-fade-in">
            <span className="font-medium text-ink">{selected.size} selected</span>
            {can('transactions:write') && <Button size="sm" variant="outline" icon={<Tags className="h-3.5 w-3.5" />} onClick={() => setCatModal(true)}>Categorise</Button>}
            <Button size="sm" variant="outline" icon={<Download className="h-3.5 w-3.5" />} onClick={() => download('/transactions/export', exportQuery('csv', true), 'transactions.csv')}>Export selected</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
        )}
        <TableExport archived={archived} onArchiveViewChange={v=>{setArchived(v);setPage(1);}} onChanged={()=>setPage(1)} resource="transactions" filters={{...filters,q:dq,archived}} total={data?.total ?? 0} selection={bulk} />
        <DataTable columns={cols} rows={data?.items} rowKey={(t) => t.id} loading={list.isFetching} error={list.error} hiddenColumns={hidden}
          sort={sort} onSort={(k) => setSort((s) => ({ key: k, order: s.key === k && s.order === 'desc' ? 'asc' : 'desc' }))}
          selectable selected={bulk.tableSelected} onSelect={(next)=>{bulk.onSelect(next);setSelected(next);}} onRowClick={(t) => setDetail(t.id)} ariaLabel="Transactions"
          empty={<EmptyState icon={<ArrowLeftRight className="h-6 w-6" />} title="No transactions found"
            body={activeCount || dq ? 'Try removing some filters.' : 'Transactions appear after the first collection or statement upload.'} />} />
        {data && <Pagination page={page} pages={data.pages} total={data.total} pageSize={pageSize} onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} />}
      </Card>
      <Modal open={catModal} onClose={() => setCatModal(false)} size="sm" title={`Categorise ${selected.size} transaction(s)`}
        footer={<><Button variant="outline" onClick={() => setCatModal(false)}>Cancel</Button><Button loading={categorise.isPending} onClick={() => categorise.mutate(undefined)}>Apply</Button></>}>
        <Field label="Category" htmlFor="bulk-cat"><Select id="bulk-cat" value={catId} onChange={(e) => setCatId(e.target.value)}>
          <option value="">Uncategorised</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      </Modal>
      </section>
      <TxDetail id={detail} onClose={() => setDetail(null)} />
    </>
  );
}
