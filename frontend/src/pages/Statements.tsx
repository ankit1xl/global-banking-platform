/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import { Eye, FileText, KeyRound, ListChecks, Upload, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, DemoBadge, Field, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { TableExport, useTableSelection } from '@/components/ui/TableExport';
import { DataTable, Pagination, TableToolbar, type Column } from '@/components/ui/DataTable';
import { ActionMenu } from '@/components/ui/Menu';
import { Notice, PageHeader } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/States';
import { Money } from '@/components/Money';
import { UploadStatementModal } from '@/features/statements/UploadStatementModal';
import { accountsApi, statementsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { useAction } from '@/hooks/useMutationToast';
import { request } from '@/services/http';
import type { Statement } from '@/types/api';
import { date, relative } from '@/utils/format';

const SOURCE: Record<string, string> = { browser_download: 'Bank browser download', provider_download: 'Downloaded', upload: 'Uploaded', demo: 'Demo download' };
const EXTRA_KEYS = ['bank_id','country','currency','file_format','source','date_from','date_to','q'];
const STEPS = [
  { icon: Wallet, title: '1. Select the right bank account', body: 'Upload one or multiple PDFs, Excel files or CSVs for that account.' },
  { icon: KeyRound, title: '2. Save its PDF password once', body: 'Open a protected statement and use Unlock & save. Other accounts keep separate passwords.' },
  { icon: ListChecks, title: '3. Review results automatically', body: <>Readable statements extract and verify. <Link className="link" to="/reconciliation">Reconciliation results</Link> update after validation.</> },
];

export default function Statements() {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [archived,setArchived]=useState(false);
  const [upload, setUpload] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(['fmt', 'src', 'dup', 'dl']));
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const account_id = params.get('account_id') ?? '';
  const status = params.get('status') ?? '';
  const extra = Object.fromEntries(EXTRA_KEYS.map(k=>[k,params.get(k) ?? '']));
  const activeExtra = EXTRA_KEYS.filter((k) => params.get(k)).length;
  const [extractionMessage, setExtractionMessage] = useState('');
  const extract = useAction(() => request<{ message: string }>('/statements/extract-pending', {
    method: 'POST', query: account_id ? { account_id } : {},
  }), { invalidate: [['statements'], ['jobs']], onSuccess: (r) => setExtractionMessage(r.message) });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const list = useQuery({ queryKey: ['statements', account_id, status, page, pageSize,archived,extra], refetchInterval: 15000,
    queryFn: () => statementsApi.list({ account_id, status, page, page_size: pageSize,archived,...extra }) });
  const exportFilters={account_id,status,archived,...extra};
  const selection=useTableSelection(JSON.stringify(exportFilters),list.data?.items);
  const setFilter = (k: string, v: string) => { if (v) params.set(k, v); else params.delete(k); setParams(params); setPage(1); };

  const cols: Column<Statement>[] = [
    { key: 'acc', header: 'Account', type: 'text', mobile: 'title', hideable: false, pin: 'left', fill: true, value: (s) => `${s.account_name} ${s.file?.original_filename ?? ''}`, cell: (s) => <div className="min-w-0"><div className="flex items-center gap-2">
      <span className="font-medium text-ink truncate">{s.account_name}</span><DemoBadge show={s.is_demo} /></div>
      <div className="text-[12px] text-muted truncate">{s.file?.original_filename}</div></div> },
    { key: 'period', header: 'Period', type: 'date', value: (s) => `${s.period_start ?? ''} – ${s.period_end ?? ''}`, cell: (s) => <span className="text-[13px] whitespace-nowrap">{date(s.period_start)} – {date(s.period_end)}</span> },
    { key: 'status', header: 'Processing', type: 'status', mobile: 'meta', filterable: true, value: (s) => s.password_required ? 'PDF password needed' : s.processing_status, cell: (s) => s.password_required ? <Badge tone="warning" dot>PDF password needed</Badge> : <StatusBadge status={s.processing_status} /> },
    { key: 'fmt', header: 'Format', type: 'badge', filterable: true, value: (s) => s.file?.format.toUpperCase() ?? '—', cell: (s) => <Badge>{s.file?.format.toUpperCase() ?? '—'}</Badge> },
    { key: 'src', header: 'Source', type: 'text', filterable: true, value: (s) => SOURCE[s.source] ?? s.source, cell: (s) => <span className="text-[13px]">{SOURCE[s.source] ?? s.source}</span> },
    { key: 'tx', header: 'Txns', label: 'Transactions', type: 'number', align: 'right', value: (s) => s.transaction_count ?? '', cell: (s) => <span className="num">{s.transaction_count ?? '—'}</span> },
    { key: 'close', header: 'Closing', label: 'Closing balance', type: 'money', align: 'right', value: (s) => s.closing_balance ?? '', cell: (s) => <Money value={s.closing_balance} currency={s.currency} className="font-medium" /> },
    { key: 'check', header: 'Arithmetic', type: 'badge', value: (s) => s.arithmetic_valid === null ? '' : s.arithmetic_valid ? 'Balances' : 'Mismatch', cell: (s) => s.arithmetic_valid === null ? <span className="text-muted text-[13px]">—</span>
      : <Badge tone={s.arithmetic_valid ? 'success' : 'warning'} dot>{s.arithmetic_valid ? 'Balances' : 'Mismatch'}</Badge> },
    { key: 'dup', header: 'Duplicate', type: 'badge', value: (s) => s.duplicate_of_id ? 'Same period' : '', cell: (s) => s.duplicate_of_id ? <Badge tone="warning">Same period</Badge> : <span className="text-muted">—</span> },
    { key: 'dl', header: 'Received', type: 'date', value: (s) => s.downloaded_at ?? s.created_at, cell: (s) => <span className="text-[13px] text-muted whitespace-nowrap">{relative(s.downloaded_at ?? s.created_at)}</span> },
    { key: 'open', header: 'Saved file', type: 'text', value: () => archived ? 'Restore to open' : 'View / download', cell: (s) => archived ? <span className="text-muted text-[13px]">Restore to open</span> : <Link className="link text-[13px] whitespace-nowrap" onClick={(e) => e.stopPropagation()} to={`/statements/${s.id}`}>View / download</Link> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, label: 'Actions', type: 'actions', align: 'right', mobile: 'hidden', width: 'w-12', hideable: false, cell: (s) => archived ? null : <ActionMenu label={`Actions for ${s.account_name} statement`} items={[
      { label: 'Open statement', icon: <Eye />, hint: 'Preview, download and processing result', onClick: () => navigate(`/statements/${s.id}`) },
    ]} /> },
  ];

  return (
    <>
      <PageHeader title="Statements" subtitle="Upload statements for an account, unlock its first protected PDF once, and let extraction and validated reconciliation continue automatically."
        actions={can('statements:write') && <>
          <Button variant="outline" loading={extract.isPending} onClick={() => extract.mutate(undefined)}>Extract pending statements</Button>
          <Button icon={<Upload className="h-4 w-4" />} onClick={() => setUpload(true)}>Upload statement</Button></>} />
      {extractionMessage && <div className="mb-4"><Notice tone="success">{extractionMessage}</Notice></div>}
      <div className="mb-4"><Notice title="Where are my downloaded statements?">Automation saves original statement files here, organised by bank account. Select an account below, then choose View / download and Download original to save a copy on your computer. Bank screenshots are available separately on the account's Screenshot &amp; balance section. If no statement appears, the bank run has not saved an original statement file yet.</Notice></div>
      <Card className="mb-4">
        <ol className="grid gap-4 sm:grid-cols-3 text-sm">
          {STEPS.map((s) => <li key={s.title} className="flex gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200"><s.icon className="h-4 w-4" /></span>
            <div><p className="font-medium text-ink">{s.title}</p><p className="mt-1 text-muted leading-relaxed">{s.body}</p></div>
          </li>)}
        </ol>
      </Card>
      <Card padded={false}>
        <TableToolbar columns={cols} hiddenColumns={hidden} onHiddenColumns={setHidden}
          summary={list.data && <><span className="num text-ink font-medium">{list.data.total.toLocaleString('en-GB')}</span> statements</>}
          filters={<>
            <Select aria-label="Account" value={account_id} onChange={(e) => setFilter('account_id', e.target.value)} className="w-full sm:w-64">
              <option value="">All accounts</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.institution.name} | {a.nickname} | {a.account_number_masked}</option>)}
            </Select>
            <Select aria-label="Status" value={status} onChange={(e) => setFilter('status', e.target.value)} className="w-full sm:w-52">
              <option value="">All statuses</option>
              {['processed', 'processed_with_warnings', 'needs_review', 'needs_ocr', 'pending', 'failed'].map((s) =>
                <option key={s} value={s}>{s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}</option>)}
            </Select>
          </>}
          filterCount={activeExtra} onClearFilters={()=>{setParams({});setPage(1);}}
          actions={activeExtra > 0 && <Button variant="ghost" size="sm" onClick={()=>{setParams({});setPage(1);}}>Clear filters</Button>}
          advanced={<div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bank"><Select value={extra.bank_id} onChange={e=>setFilter('bank_id',e.target.value)}><option value="">All banks</option>{[...new Map((accounts.data??[]).map(a=>[a.institution.id,a.institution])).values()].map(i=><option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
            <Field label="Country"><Select value={extra.country} onChange={e=>setFilter('country',e.target.value)}><option value="">All countries</option>{[...new Set(accounts.data?.map(a=>a.country_code)??[])].sort().map(c=><option key={c}>{c}</option>)}</Select></Field>
            <Field label="Currency"><Select value={extra.currency} onChange={e=>setFilter('currency',e.target.value)}><option value="">All currencies</option>{[...new Set(accounts.data?.map(a=>a.currency)??[])].sort().map(c=><option key={c}>{c}</option>)}</Select></Field>
            <Field label="File format"><Select value={extra.file_format} onChange={e=>setFilter('file_format',e.target.value)}><option value="">All formats</option>{['pdf','csv','xlsx','xls'].map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}</Select></Field>
            <Field label="Statement period from"><Input type="date" value={extra.date_from} onChange={e=>setFilter('date_from',e.target.value)} /></Field><Field label="Statement period to"><Input type="date" min={extra.date_from} value={extra.date_to} onChange={e=>setFilter('date_to',e.target.value)} /></Field>
            <Field label="Statement source"><Select value={extra.source} onChange={e=>setFilter('source',e.target.value)}><option value="">All sources</option><option value="browser_download">Bank browser download</option><option value="provider_download">Bank provider download</option><option value="upload">Manual upload</option></Select></Field>
            <Field label="Original filename"><Input value={extra.q} onChange={e=>setFilter('q',e.target.value)} placeholder="Search saved filename" /></Field>
          </div>} />
        <TableExport archived={archived} onArchiveViewChange={v=>{setArchived(v);setPage(1);}} onChanged={()=>setPage(1)} resource="statements" filters={exportFilters} total={list.data?.total ?? 0} selection={selection} />
        <DataTable selectable selected={selection.tableSelected} onSelect={selection.onSelect} columns={cols} rows={list.data?.items} rowKey={(s) => s.id} loading={list.isLoading} error={list.error} hiddenColumns={hidden}
          onRowClick={archived?undefined:(s) => navigate(`/statements/${s.id}`)} ariaLabel="Statements"
          empty={<EmptyState icon={<FileText className="h-6 w-6" />} title="No statements yet"
            body="Statements appear here when automation downloads them or when you upload an official export."
            action={can('statements:write') && <Button icon={<Upload className="h-4 w-4" />} onClick={() => setUpload(true)}>Upload statement</Button>} />} />
        {list.data && <Pagination page={page} pages={list.data.pages} total={list.data.total} pageSize={pageSize} pageSizes={[10, 25, 50, 100]} onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} />}
      </Card>
      <UploadStatementModal open={upload} onClose={() => setUpload(false)} accountId={account_id || undefined} />
    </>
  );
}
