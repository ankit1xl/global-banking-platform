/* featureos:table-standard-format1@1.8.2 */
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { Button, Card, CardHeader, Field, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { DataTable, Pagination, type Column } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/States';
import { accountsApi, statementsApi } from '@/services/api';
import { download, request } from '@/services/http';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { useAuth } from '@/stores/auth';
import type { Page } from '@/types/api';

type CandidateRow = { booking_date: string; description: string; reference: string | null; debit: string; credit: string; running_balance: string | null; evidence_quote?: string; page?: number | null; source_row?: number };
type Result = { currency?: string | null; opening_balance?: string | null; closing_balance?: string | null; period_start?: string | null; period_end?: string | null;
  rows?: CandidateRow[]; confidence?: string; findings?: string[]; ai_used?: boolean; bank?: string; account_match?: string; arithmetic_valid?: boolean | null;
  ai_result?: Result; pages?: { page: number; ocr: boolean; regions: { text: string; box: number[] }[] }[] };
type Analysis = { id: string; account_id: string; status: string; result: Result; error: string | null; created_at: string; statement_id: string | null };
type Config = { provider: string; model: string; configured: boolean; key_saved: boolean; external_processing_enabled: boolean; notice: string };
const base = '/statement-intelligence';

export function StatementIntelligence({ reviewOnly = false }: { reviewOnly?: boolean }) {
  const can = useAuth((s) => s.can); const cache = useQueryClient();
  const [accountId, setAccount] = useState(''); const [file, setFile] = useState<File | null>(null); const [consent, setConsent] = useState(false);
  const [consentScope, setConsentScope] = useState<{provider:string;model:string} | null>(null);
  const [selected, setSelected] = useState<string | null>(null); const [settings, setSettings] = useState(false); const [page, setPage] = useState(1);
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const cfg = useQuery({ queryKey: ['statement-ai-config'], queryFn: () => request<Config>(`${base}/configuration`) });
  const list = useQuery({ queryKey: ['intelligence', accountId, reviewOnly, page], queryFn: () => request<Page<Analysis>>(base, { query: { account_id: accountId, status: reviewOnly ? 'review' : undefined, page } }), refetchInterval: 4000 });
  const legacyReview = useQuery({ queryKey: ['statement-review-queue', accountId], queryFn: () => statementsApi.list({ account_id: accountId, status: 'needs_review', page_size: 100 }), enabled: reviewOnly });
  const upload = useAction(async () => {
    if (!file || !accountId) throw new Error('Select an account and statement document first.');
    if (consent && (consentScope?.provider !== cfg.data?.provider || consentScope?.model !== cfg.data?.model)) throw new Error('The AI provider changed. Review and authorise the current provider before uploading.');
    const form = new FormData(); form.append('account_id', accountId); form.append('file', file); form.append('external_consent', String(consent));
    if (consent) { form.append('consent_provider', consentScope?.provider ?? ''); form.append('consent_model', consentScope?.model ?? ''); }
    return request<Analysis>(`${base}/upload`, { method: 'POST', form });
  }, { invalidate: [['intelligence']], onSuccess: (a) => { setSelected(a.id); setFile(null); } });
  return <div className="space-y-4 mt-4"><Card><CardHeader title={reviewOnly ? 'Review required' : 'AI Statement Intelligence'} icon={<Sparkles className="h-4 w-4" />}
    subtitle="Extract, understand and verify a statement before adding its transactions. Source documents and AI suggestions remain distinguishable."
    action={can('settings:manage') && <Button variant="outline" onClick={() => setSettings(true)}>AI provider settings</Button>} />
    <Notice>{cfg.data?.configured ? `External AI (${cfg.data.provider}, model ${cfg.data.model}) is optional. It receives extracted statement text only when you select the consent checkbox below.` : 'No external AI provider is configured. Conventional PDF, spreadsheet and local OCR extraction remain available. No AI analysis is simulated.'}</Notice>
    <div className="grid sm:grid-cols-2 gap-4 mt-4"><Field label="Statement account"><Select value={accountId} onChange={(e) => { setAccount(e.target.value); setPage(1); }}><option value="">Select account</option>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.institution.name} · {a.nickname} · {a.account_number_masked}</option>)}</Select></Field>
      {can('statements:write') && <Field label="Statement document" hint="PDF, PNG/JPEG, CSV or Excel. Bank website authentication screens must never be uploaded."><Input type="file" accept=".pdf,.png,.jpg,.jpeg,.csv,.xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>}</div>
    {cfg.data?.configured && <label className="flex items-start gap-2.5 my-4 rounded-lg border border-line bg-surface-2/60 p-3 text-sm"><input className="mt-0.5 h-4 w-4 rounded border-line-strong accent-brand-700" type="checkbox" checked={consent && consentScope?.provider === cfg.data.provider && consentScope?.model === cfg.data.model} onChange={(e) => {setConsent(e.target.checked);setConsentScope(e.target.checked ? {provider:cfg.data.provider,model:cfg.data.model} : null);}} />I authorise sending this document's extracted financial text to {cfg.data.provider} using {cfg.data.model} for this analysis.</label>}
    {can('statements:write') && <Button className="mt-4" disabled={!file || !accountId} loading={upload.isPending} onClick={() => upload.mutate(undefined)}>Upload & analyse document</Button>}
    {upload.error && <Notice tone="danger">{errorText(upload.error)}</Notice>}
  </Card>
  {reviewOnly && !!legacyReview.data?.items.length && <Card><CardHeader title="Imported statements awaiting verification" /><ul className="divide-y divide-line">{legacyReview.data.items.map((st) => <li key={st.id} className="flex items-center justify-between gap-3 py-2 text-sm"><Link className="link" to={`/statements/${st.id}`}>Review statement {st.period_start ?? 'unknown period'} ? {st.processing_status}</Link><StatusBadge status={st.processing_status} /></li>)}</ul></Card>}
  <Card padded={false}><div className="px-4 pt-4"><CardHeader title={reviewOnly ? 'Documents awaiting review' : 'Analysed documents'} subtitle="Candidate rows become bank records only after explicit approval." className="mb-2" /></div>
  <DataTable rows={list.data?.items} loading={list.isLoading} error={list.error} rowKey={(a) => a.id} onRowClick={(a) => setSelected(a.id)} ariaLabel={reviewOnly ? 'Documents awaiting review' : 'Analysed documents'}
    toolbar={{ search: false, exportName: reviewOnly ? 'documents-awaiting-review' : 'analysed-documents', summary: list.data ? `${list.data.total.toLocaleString('en-GB')} document${list.data.total === 1 ? '' : 's'}` : undefined }}
    empty={<EmptyState icon={<Sparkles className="h-6 w-6" />} title={reviewOnly ? 'Nothing waiting for review' : 'No documents analysed yet'} body="Upload a statement document above to extract and verify its transactions." />} columns={[
    { key: 'time', header: 'Uploaded', type: 'date', sortable: true, value: (a) => a.created_at, cell: (a) => <span className="text-[13px] whitespace-nowrap">{new Date(a.created_at).toLocaleString('en-GB')}</span> },
    { key: 'account', header: 'Account', mobile: 'title', sortable: true, value: (a) => accounts.data?.find((v) => v.id === a.account_id)?.nickname ?? 'Account', cell: (a) => <span className="font-medium text-ink">{accounts.data?.find((v) => v.id === a.account_id)?.nickname ?? 'Account'}</span> },
    { key: 'status', header: 'Status', type: 'status', mobile: 'meta', sortable: true, value: (a) => a.status, cell: (a) => <StatusBadge status={a.status} /> },
    { key: 'method', header: 'Analysis method', value: (a) => a.result.ai_used ? 'AI suggestions + local evidence' : 'Local extraction', cell: (a) => <span className="text-[13px] text-muted">{a.result.ai_used ? 'AI suggestions + local evidence' : 'Local extraction'}</span> },
    { key: 'review', header: <span className="sr-only">Action</span>, label: 'Action', type: 'actions', align: 'right', hideable: false, cell: (a) => <Button variant="outline" size="sm" onClick={(e) => { e.stopPropagation(); setSelected(a.id); }}>View & review</Button> },
  ]} />{list.data && <Pagination page={page} pages={list.data.pages} total={list.data.total} pageSize={20} onPage={setPage} />}</Card>
  {settings && cfg.data && <AIConfiguration initial={cfg.data} close={() => setSettings(false)} />}
  {selected && <AnalysisReview id={selected} close={() => { setSelected(null); void cache.invalidateQueries({ queryKey: ['intelligence'] }); }} />}
  </div>;
}

function AIConfiguration({ initial, close }: { initial: Config; close: () => void }) {
  const [provider, setProvider] = useState(initial.provider); const [model, setModel] = useState(initial.model); const [key, setKey] = useState(''); const [enabled, setEnabled] = useState(initial.external_processing_enabled);
  const save = useAction(() => request(`${base}/configuration`, { method: 'PUT', body: { provider, model, external_processing_enabled: enabled, ...(key ? { api_key: key } : {}) } }), { success: 'AI configuration saved', invalidate: [['statement-ai-config']], onSuccess: close });
  return <Modal open title="AI provider settings" onClose={close}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
    <Field label="Provider"><Select value={provider} onChange={(e) => setProvider(e.target.value)}><option value="disabled">Disabled — local parsing only</option><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option></Select></Field>
    <Field label="Model" hint="Enter a model ID enabled for your provider account."><Input value={model} onChange={(e) => setModel(e.target.value)} /></Field>
    <Field label="API key" hint={initial.key_saved ? 'A key is saved. Leave blank to retain it for the same provider.' : 'Stored encrypted; never returned to the browser.'}><Input type="password" autoComplete="new-password" value={key} onChange={(e) => setKey(e.target.value)} /></Field>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Enable optional external document processing</label>
    <Notice>Enabling a provider does not send existing documents. Each new upload still requires explicit authorisation. Provider charges and availability apply.</Notice>
    {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}<Button type="submit" loading={save.isPending}>Save configuration</Button>
  </form></Modal>;
}

function AnalysisReview({ id, close }: { id: string; close: () => void }) {
  const q = useQuery({ queryKey: ['intelligence-detail', id], queryFn: () => request<Analysis>(`${base}/${id}`), refetchInterval: (v) => v.state.data?.status === 'queued' ? 2000 : false });
  return <Modal open onClose={close} size="xl" title="Statement analysis & review" description="Candidate data is not a bank record until you approve it.">
    {q.error && <Notice tone="danger">{errorText(q.error)}</Notice>}{q.data ? <ReviewEditor key={`${id}:${q.data.status}`} analysis={q.data} updated={() => void q.refetch()} /> : <p>Loading document analysis…</p>}
  </Modal>;
}

function ReviewEditor({ analysis: a, updated }: { analysis: Analysis; updated: () => void }) {
  const can = useAuth((s) => s.can); const r = a.result;
  const [fields, setFields] = useState({ currency: r.currency ?? '', opening_balance: r.opening_balance ?? '', closing_balance: r.closing_balance ?? '', period_start: r.period_start ?? '', period_end: r.period_end ?? '' });
  const [rows, setRows] = useState<CandidateRow[]>((r.rows ?? []).map((v) => ({ booking_date: v.booking_date, description: v.description, reference: v.reference, debit: v.debit, credit: v.credit, running_balance: v.running_balance, evidence_quote: v.evidence_quote ?? '', page: v.page ?? null })));
  const [confirmed, setConfirmed] = useState(false); const [note, setNote] = useState(''); const [reject, setReject] = useState(false);
  const review = useAction(() => request(`${base}/${a.id}/review`, { method: 'POST', body: { ...fields, rows, account_confirmed: confirmed, review_note: note, decision: 'approve' } }), { success: 'Approved statement imported', invalidate: [['transactions'], ['statements'], ['accounts'], ['intelligence']], onSuccess: updated });
  const discard = useAction(() => request(`${base}/${a.id}/reject`, { method: 'POST', body: { reason: note } }), { success: 'Document rejected; no transactions imported', onSuccess: () => { setReject(false); updated(); } });
  const original = useAction(() => download(`${base}/${a.id}/file`));
  const editable = a.status === 'needs_review' && can('statements:write');
  function approve(e: FormEvent) { e.preventDefault(); review.mutate(undefined); }
  type IndexedRow = CandidateRow & { _i: number };
  const indexed: IndexedRow[] = rows.map((row, i) => ({ ...row, _i: i }));
  const EDITABLE = ['booking_date', 'description', 'reference', 'debit', 'credit', 'running_balance'] as const;
  const LABELS: Record<typeof EDITABLE[number], string> = { booking_date: 'Date', description: 'Description', reference: 'Reference', debit: 'Debit', credit: 'Credit', running_balance: 'Running balance' };
  const rowCols: Column<IndexedRow>[] = [
    ...EDITABLE.map((key): Column<IndexedRow> => ({ key, header: LABELS[key], type: key === 'booking_date' ? 'date' : key === 'debit' || key === 'credit' || key === 'running_balance' ? 'money' : 'text',
      align: 'left', mobile: key === 'description' ? 'title' : 'field', hideable: key !== 'description', sortable: true, filterable: key === 'booking_date' ? { kind: 'select' } : undefined,
      value: (r) => r[key] ?? '',
      cell: (r) => <Input className={key === 'description' ? 'min-w-48' : 'min-w-28'} aria-label={`${key} row ${r._i+1}`} disabled={!editable} type={key === 'booking_date' ? 'date' : 'text'} value={r[key] ?? ''}
        onChange={(e) => setRows(rows.map((v, index) => index === r._i ? { ...v, [key]: e.target.value || (key === 'reference' || key === 'running_balance' ? null : '') } : v))} /> })),
    { key: 'source', header: 'Source', filterable: true, value: (r) => r.page ? `Page ${r.page}` : `Row ${r._i+1}`, cell: (r) => <span className="text-xs text-muted whitespace-nowrap">{r.page ? `Page ${r.page}` : `Row ${r._i+1}`}</span> },
    { key: 'remove', header: <span className="sr-only">Actions</span>, label: 'Actions', type: 'actions', align: 'right', hideable: false, mobile: 'meta',
      cell: (r) => editable ? <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, index) => index !== r._i))}>Remove</Button> : null },
  ];
  return <div className="space-y-4"><div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2/60 p-3"><StatusBadge status={a.status} /><Button variant="outline" size="sm" loading={original.isPending} onClick={() => original.mutate(undefined)}>Download original evidence</Button>{a.statement_id && <Link className="link text-sm" to={`/statements/${a.statement_id}`}>Open approved statement</Link>}</div>
    {a.error && <Notice tone="warning">{a.error}</Notice>}{a.status === 'queued' && <Notice>Extraction is queued in the background. This view updates when it finishes.</Notice>}
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-sm">{[['Bank selected', r.bank ?? 'Not extracted'], ['Account match', r.account_match ?? 'Not verified'], ['Confidence', r.confidence ?? 'Pending'], ['Method', r.ai_used ? 'External AI suggestions available' : 'Local extraction only']].map(([k, v]) => <div key={k}><dt className="text-[12px] text-muted">{k}</dt><dd className="font-medium text-ink capitalize">{v}</dd></div>)}</dl>
    {r.findings?.map((text, i) => <Notice key={i} tone="info">{text}</Notice>)}
    {r.ai_result && <details className="border border-line rounded-xl p-4"><summary className="text-sm cursor-pointer font-medium">AI suggestions — verify against source evidence</summary><pre className="text-xs overflow-auto max-h-72 mt-3">{JSON.stringify(r.ai_result, null, 2)}</pre></details>}
    <form className="space-y-4" onSubmit={approve}><div className="grid sm:grid-cols-2 gap-3">{Object.entries(fields).map(([key, value]) => <Field key={key} label={key.replaceAll('_', ' ')}><Input required disabled={!editable} type={key.startsWith('period') ? 'date' : 'text'} value={value} onChange={(e) => setFields((f) => ({ ...f, [key]: e.target.value }))} /></Field>)}</div>
      <p className="text-xs text-muted">Statement balances are historical values. Approval does not turn a closing balance into a live bank balance.</p>
      <div className="overflow-hidden rounded-xl border border-line"><DataTable rows={indexed} rowKey={(r) => String(r._i)} density="compact" ariaLabel="Extracted rows"
        toolbar={{ search: { placeholder: 'Search extracted rows' }, exportName: 'extracted-rows' }} pageSize={20} columns={rowCols}
        empty={<p className="px-4 py-6 text-sm text-muted">No candidate rows were extracted. Add a reviewed row below.</p>} /></div>
      {editable && <><Button variant="outline" size="sm" onClick={() => setRows([...rows, { booking_date: '', description: '', reference: null, debit: '0', credit: '0', running_balance: null, evidence_quote: '', page: null }])}>Add reviewed row</Button>
        <Field label="Review note"><Input required minLength={3} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <label className="flex items-start gap-2.5 rounded-lg border border-line bg-surface-2/60 p-3 text-sm"><input className="mt-0.5 h-4 w-4 rounded border-line-strong accent-brand-700" required type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I checked the source document, account identity, currency, dates and corrected transaction values. I authorise importing these reviewed rows.</label>
        {review.error && <Notice tone="danger">{errorText(review.error)}</Notice>}<div className="flex gap-3 flex-wrap"><Button type="submit" loading={review.isPending} disabled={!rows.length || !confirmed}>Approve & import validated rows</Button><Button variant="outline" disabled={note.trim().length < 3} onClick={() => setReject(true)}>Reject document</Button></div></>}
    </form>
    {r.pages && <details className="border border-line rounded-xl p-4"><summary className="cursor-pointer text-sm">Source pages and text regions</summary>{r.pages.map((page) => <div key={page.page} className="mt-4"><p className="text-sm font-medium">Page {page.page} · {page.ocr ? 'Local OCR — verify visually' : 'PDF text'}</p>{page.regions.map((region, i) => <pre key={i} className="mt-2 text-xs whitespace-pre-wrap break-words border-l-2 border-line pl-3">{region.text}<span className="block text-muted">Region {region.box.map((v) => Math.round(v)).join(', ')}</span></pre>)}</div>)}</details>}
    <ConfirmDialog open={reject} onClose={() => setReject(false)} destructive onConfirm={() => discard.mutate(undefined)} loading={discard.isPending} title="Reject this document?" confirmLabel="Reject document" body="No extracted transactions will be imported. The original document and review decision remain recorded." />
  </div>;
}
