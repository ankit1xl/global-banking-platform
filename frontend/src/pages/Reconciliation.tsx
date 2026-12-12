/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { BookOpen, Download, FileCheck2, GitCompareArrows, HelpCircle, Play, Scale, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, CardHeader, Field, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { DataTable, Pagination, TableToolbar, colName, columnValue, downloadCsv, type Column } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { MetricCard, Notice, PageHeader } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/States';
import { Money } from '@/components/Money';
import { errorText, useAction } from '@/hooks/useMutationToast';
import { accountsApi, reconApi, statementsApi, transactionsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import type { ReconSession } from '@/types/api';
import { date, daysAgo, isoDate, pct, relative } from '@/utils/format';

function RunModal({ open, onClose, accountId }: { open: boolean; onClose: () => void; accountId?: string }) {
  const navigate = useNavigate();
  const [acc, setAcc] = useState('');
  const [mode, setMode] = useState<'statement' | 'period'>('statement');
  const [st, setSt] = useState('');
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(isoDate(new Date()));
  useEffect(() => { if (open) { setAcc(accountId ?? ''); setSt(''); } }, [open, accountId]);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(), enabled: open });
  const stmts = useQuery({ queryKey: ['statements', 'for', acc], enabled: open && !!acc,
    queryFn: () => statementsApi.list({ account_id: acc, page_size: 50 }) });
  const run = useAction(() => reconApi.run(mode === 'statement' ? { account_id: acc, statement_id: st } : { account_id: acc, period_start: from, period_end: to }),
    { success: 'Reconciliation complete', invalidate: [['recon'], ['transactions'], ['analytics']], onSuccess: (s) => { onClose(); navigate(`/reconciliation/${s.id}`); } });
  const submit = (e: FormEvent) => { e.preventDefault(); run.mutate(undefined); };
  const ok = acc && (mode === 'statement' ? st : from && to);
  return (
    <Modal open={open} onClose={onClose} title="Run reconciliation" description="Deterministic matching of bank transactions against your cash-book, with opening/closing balance verification."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" form="run-rec" disabled={!ok} loading={run.isPending} icon={<Play className="h-4 w-4" />}>Run</Button></>}>
      <form id="run-rec" onSubmit={submit} className="space-y-4">
        {run.error && <Notice tone="danger">{errorText(run.error)}</Notice>}
        <Field label="Account" htmlFor="rr-acc"><Select id="rr-acc" value={acc} onChange={(e) => { setAcc(e.target.value); setSt(''); }}>
          <option value="">Select account…</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.nickname}</option>)}</Select></Field>
        <div role="tablist" aria-label="Reconciliation scope" className="inline-flex rounded-lg border border-line bg-surface-2 p-1 gap-0.5">
          {(['statement', 'period'] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
            className={clsx('rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors', mode === m ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink')}>{m === 'statement' ? 'By statement' : 'By period'}</button>)}
        </div>
        {mode === 'statement' ? (
          <Field label="Statement" htmlFor="rr-st"><Select id="rr-st" value={st} disabled={!acc} onChange={(e) => setSt(e.target.value)}>
            <option value="">Select statement…</option>{stmts.data?.items.filter((s) => s.period_start && s.arithmetic_valid && ['processed', 'processed_with_warnings'].includes(s.processing_status)).map((s) =>
              <option key={s.id} value={s.id}>{date(s.period_start)} – {date(s.period_end)} · {s.transaction_count} txns</option>)}</Select></Field>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            <Field label="From" htmlFor="rr-f"><Input id="rr-f" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="To" htmlFor="rr-t"><Input id="rr-t" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
        )}
      </form>
    </Modal>
  );
}

export function ImportBook({ open, onClose, accountId }: { open: boolean; onClose: () => void; accountId?: string }) {
  const [acc, setAcc] = useState('');
  const [file, setFile] = useState<File | null>(null);
  useEffect(() => { if (open) { setAcc(accountId ?? ''); setFile(null); } }, [open, accountId]);
  const ref = useRef<HTMLInputElement>(null);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(), enabled: open });
  const imp = useAction(() => transactionsApi.importBook(acc, file!), { success: (r) => `${r.created} entries imported (${r.skipped_duplicates} duplicates skipped). ${r.reconciliations_queued ?? 0} reconciliation check(s) queued automatically.`,
    invalidate: [['book'], ['recon']], onSuccess: onClose });
  return (
    <Modal open={open} onClose={onClose} title="Import cash-book entries" description="Upload your internal accounting/ERP records, not the bank statement. CSV or Excel: Date, Description, Amount (or Debit/Credit), optional Reference. Re-imports are de-duplicated."
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!acc || !file} loading={imp.isPending} onClick={() => imp.mutate(undefined)}
        icon={<Upload className="h-4 w-4" />}>Import</Button></>}>
      <div className="space-y-4">
        {imp.error && <Notice tone="danger">{errorText(imp.error)}</Notice>}
        <Field label="Account" htmlFor="ib-acc"><Select id="ib-acc" value={acc} onChange={(e) => setAcc(e.target.value)}>
          <option value="">Select account…</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.nickname}</option>)}</Select></Field>
        <div className="rounded-xl border border-dashed border-line bg-surface-2/50 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <Upload className="h-5 w-5 text-brand-600 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1 text-sm">{file ? <span className="font-medium text-ink break-all">{file.name}</span> : <span className="text-muted">CSV or Excel export of your cash-book</span>}</div>
          <Button variant="outline" size="sm" onClick={() => ref.current?.click()}>{file ? 'Change file' : 'Choose file…'}</Button>
          <input ref={ref} type="file" accept=".csv,.xlsx,.xls" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
      </div>
    </Modal>
  );
}

export default function Reconciliation() {
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [status, setStatus] = useState('');
  const [run, setRun] = useState(false);
  const [imp, setImp] = useState(false);
  const [params, setParams] = useSearchParams();
  const accountId = params.get('account_id') ?? '';
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const list = useQuery({ queryKey: ['recon', 'sessions', page, pageSize, status, accountId], refetchInterval: 5000,
    queryFn: () => reconApi.sessions({ page, page_size: pageSize, status, account_id: accountId }) });
  const latest = list.data?.items ?? [];
  const balanced = latest.filter((s) => s.status === 'balanced').length;

  const cols: Column<ReconSession>[] = [
    { key: 'acc', header: 'Account', type: 'text', mobile: 'title', hideable: false, pin: 'left', fill: true, value: (s) => `${s.account_name} ${s.period_start} – ${s.period_end} ${s.trigger}`, cell: (s) => <div className="min-w-0"><div className="font-medium text-ink truncate">{s.account_name}</div>
      <div className="text-[12px] text-muted truncate">{date(s.period_start)} – {date(s.period_end)} · <span className="capitalize">{s.trigger}</span></div></div> },
    { key: 'st', header: 'Status', type: 'status', mobile: 'meta', filterable: true, value: (s) => s.status, cell: (s) => <StatusBadge status={s.status} /> },
    { key: 'scope', header: 'Checks', type: 'text', filterable: true, value: (s) => s.summary?.has_book_side ? 'Bank + cash-book' : s.summary?.has_statement ? 'Statement integrity' : 'Evidence needed', cell: (s) => <span className="text-xs text-muted">{s.summary?.has_book_side ? 'Bank + cash-book' : s.summary?.has_statement ? 'Statement integrity' : 'Evidence needed'}</span> },
    { key: 'm', header: 'Matched', type: 'text', align: 'right', value: (s) => `${s.matched_count}/${s.bank_transaction_count}`, cell: (s) => <span className="num">{s.matched_count}/{s.bank_transaction_count}</span> },
    { key: 'sg', header: 'Suggested', type: 'number', align: 'right', value: (s) => s.suggested_count, cell: (s) => <span className="num">{s.suggested_count}</span> },
    { key: 'ex', header: 'Exceptions', type: 'number', align: 'right', value: (s) => s.exception_count, cell: (s) => <span className={clsx('num', s.exception_count ? 'font-medium text-amber-700 dark:text-amber-400' : 'text-muted')}>{s.exception_count}</span> },
    { key: 'rate', header: 'Match rate', type: 'number', align: 'right', value: (s) => s.match_rate ?? '', cell: (s) => <span className="num">{pct(s.match_rate)}</span> },
    { key: 'diff', header: 'Difference', label: 'Balance difference', type: 'money', align: 'right', value: (s) => s.balance_difference ?? '', cell: (s) => s.balance_difference === null ? <span className="text-muted">—</span>
      : <Money value={s.balance_difference} className={Number(s.balance_difference) === 0 ? 'text-olive-700 dark:text-olive-400' : 'text-amber-700 dark:text-amber-400'} /> },
    { key: 'at', header: 'Run', type: 'date', value: (s) => s.created_at, cell: (s) => <span className="text-[13px] text-muted whitespace-nowrap">{relative(s.created_at)}</span> },
  ];
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const exportRuns = () => { const exportable = cols.filter((c) => !hidden.has(c.key)); downloadCsv('reconciliation-runs', exportable.map(colName), latest.map((s) => exportable.map((c) => columnValue(c, s)))); };

  return (
    <>
      <PageHeader title="Reconciliation"
        subtitle="Validated statements reconcile automatically. Import the account’s cash-book to match your records; uncertain matches stay in review."
        actions={<>
          {can('transactions:write') && <Button variant="outline" icon={<BookOpen className="h-4 w-4" />} onClick={() => setImp(true)}>Import cash-book</Button>}
          {can('reconciliation:write') && <Button icon={<GitCompareArrows className="h-4 w-4" />} onClick={() => setRun(true)}>Run reconciliation</Button>}</>} />
      <Card className="mb-4"><ul className="grid gap-4 sm:grid-cols-3 text-sm">
        {[{ icon: Scale, t: 'Statement checks', b: <>Opening balance + credits − debits is checked against the closing balance.</> },
          { icon: FileCheck2, t: 'Cash-book matching', b: <>Import entries for the same account to compare amounts, dates and references.</> },
          { icon: HelpCircle, t: 'Needs attention?', b: <>Password-blocked or unclear extraction waits on the <Link className="link" to="/statements?status=needs_review">Statements page</Link>.</> }].map((i) =>
          <li key={i.t} className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200"><i.icon className="h-4 w-4" /></span>
            <div><p className="font-medium text-ink">{i.t}</p><p className="mt-1 text-muted leading-relaxed">{i.b}</p></div></li>)}
      </ul></Card>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mb-4">
        <MetricCard label="Sessions" value={list.data?.total ?? '—'} tone="brand" icon={<GitCompareArrows />} loading={list.isLoading} />
        <MetricCard label="Checks passed" sub="this page" value={balanced} tone="olive" loading={list.isLoading} />
        <MetricCard label="With exceptions" sub="this page" value={latest.length - balanced} tone={latest.length - balanced ? 'amber' : 'slate'} loading={list.isLoading} />
        <MetricCard label="Open suggestions" sub="this page" value={latest.reduce((a, s) => a + s.suggested_count, 0)} tone="accent" loading={list.isLoading} />
      </div>
      <Card padded={false}>
        <div className="px-4 pt-4"><CardHeader title="Reconciliation history" subtitle="Every saved check, newest first. Open a run to review matches and exceptions." className="mb-2" /></div>
        <TableToolbar columns={cols} hiddenColumns={hidden} onHiddenColumns={setHidden}
          actions={<Button variant="outline" size="sm" icon={<Download className="h-3.5 w-3.5" />} disabled={!latest.length} aria-label="Export CSV" onClick={exportRuns}>Export</Button>}
          summary={list.data && <><span className="num text-ink font-medium">{list.data.total.toLocaleString('en-GB')}</span> runs</>} filters={<>
          <Select aria-label="Bank account" value={accountId} onChange={e => { if (e.target.value) params.set('account_id', e.target.value); else params.delete('account_id'); setParams(params); setPage(1); }} className="w-full sm:w-64">
            <option value="">All bank accounts</option>{accounts.data?.map(a => <option key={a.id} value={a.id}>{a.nickname} · {a.account_number_masked}</option>)}
          </Select>
          <Select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-full sm:w-52">
            <option value="">All statuses</option><option value="balanced">Balanced</option><option value="completed_with_exceptions">With exceptions</option>
          </Select>
        </>} />
        <DataTable columns={cols} hiddenColumns={hidden} rows={list.data?.items} rowKey={(s) => s.id} loading={list.isLoading} error={list.error}
          onRowClick={(s) => navigate(`/reconciliation/${s.id}`)} ariaLabel="Reconciliation history"
          empty={<EmptyState icon={<GitCompareArrows className="h-6 w-6" />} title="No reconciliation runs yet"
            body="Automation reconciles every processed statement. You can also import a cash-book and run one manually." />} />
        {list.data && <Pagination page={page} pages={list.data.pages} total={list.data.total} pageSize={pageSize} pageSizes={[10, 25, 50, 100]} onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} />}
      </Card>
      <RunModal open={run} onClose={() => setRun(false)} accountId={accountId} />
      <ImportBook open={imp} accountId={accountId} onClose={() => setImp(false)} />
    </>
  );
}
