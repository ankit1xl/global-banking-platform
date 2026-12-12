/* featureos:table-standard-format1@1.8.2 */
import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Download, ExternalLink, FileText, GitCompareArrows, Pencil, ShieldCheck } from 'lucide-react';
import { Button, Card, CardHeader, Field, Input, Select, Textarea, Badge, Toggle } from '@/components/ui/primitives';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/States';
import { Money } from '@/components/Money';
import { accountsApi, statementsApi } from '@/services/api';
import { download } from '@/services/http';
import { useAction } from '@/hooks/useMutationToast';
import { finzolaApi, ROOT, type BridgeItem, type MappingDraft, type Pipeline } from './api';

const empty: MappingDraft = { external_org_id: '', account_id: '', routing_field: 'default', routing_value: '',
  amount_field: 'net_amount', amount_units: '', date_field: 'due_date', reference_field: 'invoice_number', direction: 'debit', enabled: true };
export function MatchPanel({ pipeline, editable, page, setPage }: { pipeline: Pipeline; editable: boolean; page: number; setPage: (p: number) => void }) {
  const navigate = useNavigate();
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const [draft, setDraft] = useState<MappingDraft>(empty);
  const [account, setAccount] = useState('');
  const [statement, setStatement] = useState('');
  const [reason, setReason] = useState('');
  const [review, setReview] = useState<BridgeItem | null>(null);
  const [reviewReason, setReviewReason] = useState('');
  const [decision, setDecision] = useState<'retain' | 'replace_unmatched' | 'cancel'>('retain');
  const stmts = useQuery({ queryKey: ['finzola', 'evidence', account], queryFn: () => statementsApi.list({ account_id: account, page_size: 100 }), enabled: !!account });
  const preview = useQuery({ queryKey: ['finzola', 'review', review?.id], queryFn: () => finzolaApi.reviewPreview(review!.id), enabled: !!review });
  const save = useAction(() => finzolaApi.saveMapping(draft), { success: r => r.comparison_queued ? 'Account mapping saved; comparison processing queued' : 'Account mapping saved. Configure the gateway to start importing.', invalidate: [['finzola']] });
  const process = useAction(finzolaApi.process, { success: 'Comparison queued', invalidate: [['finzola'], ['recon']] });
  const evidence = useAction(() => finzolaApi.reviewEvidence(statement, reason), { success: r => r.comparison_queued ? 'Bank evidence reviewed; comparison queued' : 'Bank evidence reviewed. Configure and import Finzola data to compare.', invalidate: [['finzola']], onSuccess: () => setReason('') });
  const reviewSave = useAction(() => finzolaApi.review(review!.id, { reason: reviewReason, decision }), { success: 'Source review saved', invalidate: [['finzola']], onSuccess: () => setReview(null) });
  const exportItems = useAction(() => download(`${ROOT}/custom-api/pipeline/export`, { format: 'csv' }, 'finzola-comparison.csv'));
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate(undefined); };
  const accountName = (id: string | null | undefined) => accounts.data?.find(a => a.id === id)?.nickname ?? id;
  return <div className="space-y-4">
    <Card><CardHeader icon={<GitCompareArrows className="h-4 w-4" />} title="Route expenses to the correct account" subtitle="External organization IDs are Finzola IDs. Choose a local bank account separately; currency and amount units are validated." />
      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Field label="Finzola organization ID" htmlFor="fz-map-org"><Input id="fz-map-org" required disabled={!editable} value={draft.external_org_id} onChange={e => setDraft({ ...draft, external_org_id: e.target.value })} /></Field>
          <Field label="Local bank account" htmlFor="fz-map-account"><Select id="fz-map-account" required disabled={!editable} value={draft.account_id} onChange={e => setDraft({ ...draft, account_id: e.target.value })}><option value="">Choose account…</option>{accounts.data?.filter(a => !a.is_demo).map(a => <option key={a.id} value={a.id}>{a.nickname} · {a.account_number_masked} · {a.currency}</option>)}</Select></Field>
          <Field label="Routing" htmlFor="fz-map-route"><Select id="fz-map-route" disabled={!editable} value={draft.routing_field} onChange={e => setDraft({ ...draft, routing_field: e.target.value as MappingDraft['routing_field'], routing_value: '' })}><option value="default">Default for this organization</option><option value="vendor_id">Exact vendor ID</option><option value="bank_account_id">Exact Finzola bank account ID</option></Select></Field>
          {draft.routing_field !== 'default' && <Field label="Exact routing value" htmlFor="fz-map-value"><Input id="fz-map-value" required disabled={!editable} value={draft.routing_value} onChange={e => setDraft({ ...draft, routing_value: e.target.value })} /></Field>}
          <Field label="Amount field" htmlFor="fz-map-amount"><Select id="fz-map-amount" disabled={!editable} value={draft.amount_field} onChange={e => setDraft({ ...draft, amount_field: e.target.value as MappingDraft['amount_field'] })}><option value="net_amount">net_amount</option><option value="amount">amount</option></Select></Field>
          <Field label="Source amount units" htmlFor="fz-map-units" hint="Choose explicitly: INR 1250.50 or 125050 paise."><Select id="fz-map-units" required disabled={!editable} value={draft.amount_units} onChange={e => setDraft({ ...draft, amount_units: e.target.value as MappingDraft['amount_units'] })}><option value="">Choose units…</option><option value="major">Major units (1250.50 INR)</option><option value="minor">Minor units (125050 paise)</option></Select></Field>
          <Field label="Expected date field" htmlFor="fz-map-date"><Select id="fz-map-date" disabled={!editable} value={draft.date_field} onChange={e => setDraft({ ...draft, date_field: e.target.value as MappingDraft['date_field'] })}>{['due_date','expected_payment_date','payment_date'].map(v => <option key={v}>{v}</option>)}</Select></Field>
          <Field label="Reference field" htmlFor="fz-map-ref"><Select id="fz-map-ref" disabled={!editable} value={draft.reference_field} onChange={e => setDraft({ ...draft, reference_field: e.target.value as MappingDraft['reference_field'] })}><option value="invoice_number">invoice_number</option><option value="transaction_reference">Finance transaction_reference</option></Select></Field>
          <Field label="Direction" htmlFor="fz-map-direction"><Select id="fz-map-direction" disabled={!editable} value={draft.direction} onChange={e => setDraft({ ...draft, direction: e.target.value as 'debit' | 'credit' })}><option value="debit">Debit / outgoing</option><option value="credit">Credit / incoming</option></Select></Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/40 px-3.5 py-2.5"><Toggle size="sm" label="Mapping enabled" checked={draft.enabled} disabled={!editable} onChange={v => setDraft({ ...draft, enabled: v })} /><span className="text-sm text-ink">Mapping enabled</span></div>
          {editable && <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => setDraft(empty)}>Clear form</Button><Button type="submit" loading={save.isPending}>Save account mapping</Button></div>}
        </div>
      </form>
      {pipeline.mappings.length > 0 && <div className="mt-5 border-t border-line pt-4"><p className="eyebrow mb-2">Saved mappings</p><div className="overflow-hidden rounded-lg border border-line">
        <DataTable rows={pipeline.mappings} rowKey={m => m.id} density="compact" pageSize={10} ariaLabel="Saved mappings" toolbar={{ search: true, exportName: 'finzola-mappings' }}
          rowActions={editable ? m => [{ label: 'Edit mapping', icon: <Pencil />, onClick: () => { const { id: _id, revision: _revision, ...body } = m; void _id; void _revision; setDraft(body); } }] : undefined}
          columns={[
            { key: 'org', header: 'Finzola organization', label: 'Finzola organization', type: 'text', sortable: true, mobile: 'title', value: m => m.external_org_id, cell: m => <span className="font-medium text-ink">{m.external_org_id}</span> },
            { key: 'routing', header: 'Routing', label: 'Routing', type: 'text', filterable: true, value: m => `${m.routing_field}${m.routing_value ? `: ${m.routing_value}` : ''}`, cell: m => <span className="text-muted">{m.routing_field}{m.routing_value ? `: ${m.routing_value}` : ''}</span> },
            { key: 'account', header: 'Local account', label: 'Local account', type: 'text', fill: true, sortable: true, filterable: true, value: m => accountName(m.account_id) ?? '', cell: m => <span className="text-muted">{accountName(m.account_id)}</span> },
            { key: 'enabled', header: 'State', label: 'State', type: 'status', sortable: true, filterable: true, mobile: 'meta', value: m => m.enabled ? 'Enabled' : 'Disabled', cell: m => <Badge dot tone={m.enabled ? 'success' : 'neutral'}>{m.enabled ? 'Enabled' : 'Disabled'}</Badge> },
          ]} /></div></div>}
    </Card>
    <Card><CardHeader icon={<ShieldCheck className="h-4 w-4" />} title="Review the original bank evidence" subtitle="Finzola expenses cannot prove payment. Compare only statements you have checked against their original bank export." />
      <form onSubmit={e => { e.preventDefault(); evidence.mutate(undefined); }} className="grid gap-4 sm:grid-cols-2">
        <Field label="Evidence account" htmlFor="fz-evidence-account"><Select id="fz-evidence-account" required value={account} onChange={e => { setAccount(e.target.value); setStatement(''); }}><option value="">Choose account…</option>{accounts.data?.filter(a => !a.is_demo).map(a => <option key={a.id} value={a.id}>{a.nickname} · {a.account_number_masked}</option>)}</Select></Field>
        <Field label="Validated bank statement" htmlFor="fz-evidence-statement"><Select id="fz-evidence-statement" required value={statement} onChange={e => setStatement(e.target.value)}><option value="">Choose statement…</option>{stmts.data?.items.filter(s => s.arithmetic_valid && ['processed','processed_with_warnings'].includes(s.processing_status)).map(s => <option key={s.id} value={s.id}>{s.file?.original_filename} · {s.period_start}–{s.period_end}</option>)}</Select></Field>
        <Field label="Evidence review note" htmlFor="fz-evidence-note"><Input id="fz-evidence-note" minLength={3} required value={reason} disabled={!editable} onChange={e => setReason(e.target.value)} placeholder="What did you verify against the original?" /></Field>
        <div className="flex flex-wrap items-end justify-between gap-3">{statement ? <Link className="link text-sm inline-flex items-center gap-1" to={`/statements/${statement}`}>Open original and extracted figures<ExternalLink className="h-3.5 w-3.5" /></Link> : <span />}{editable && <Button type="submit" loading={evidence.isPending} disabled={!statement}>Allow this reviewed bank evidence</Button>}</div>
      </form>
    </Card>
    <Card padded={false}><div className="p-5 pb-0"><CardHeader title="Expected payments & bank comparison" subtitle="An approved expense is an expectation. Only a confirmed, reviewed bank match is labelled reconciled." /></div>
      <DataTable rows={pipeline.items} rowKey={r => r.id} ariaLabel="Expected payments" empty={<EmptyState title="No expected payments yet" body="Save an account mapping and import Finzola data to see comparisons here." />}
        toolbar={{ search: true, exportName: false, summary: `${pipeline.total} expected payments`,
          actions: <><Button variant="outline" size="sm" icon={<Download className="h-3.5 w-3.5" />} loading={exportItems.isPending} onClick={() => exportItems.mutate(undefined)}>Export</Button>{editable && <Button size="sm" loading={process.isPending} onClick={() => process.mutate(undefined)}>Compare now</Button>}</> }}
        rowActions={i => [
          ...(i.session_id ? [{ label: 'Report', icon: <FileText />, onClick: () => navigate(`/reconciliation/${i.session_id}`) }] : []),
          ...(editable ? [{ label: 'Review source', icon: <ShieldCheck />, onClick: () => { setReview(i); setDecision('retain'); setReviewReason(''); } }] : []),
        ]}
        columns={[
        { key: 'source', header: 'Source expense', label: 'Source expense', type: 'text', sortable: true, mobile: 'title', value: i => `${i.external_id} ${i.external_org_id}`, cell: i => <div><p className="font-medium text-ink">{i.external_id}</p><p className="text-xs text-muted">{i.external_org_id}</p></div> },
        { key: 'amount', header: 'Expected', label: 'Expected', type: 'money', align: 'right', sortable: true, mobile: 'meta', value: i => i.expected.amount ?? '', cell: i => i.expected.amount ? <Money value={i.expected.amount} currency={i.expected.currency} /> : '—' },
        { key: 'date', header: 'Date / reference', label: 'Date / reference', type: 'date', sortable: true, value: i => `${i.expected.date ?? ''} ${i.expected.reference ?? ''}`.trim(), cell: i => <div className="text-[13px]"><span className="num">{i.expected.date ?? '—'}</span><p className="text-muted">{i.expected.reference}</p></div> },
        { key: 'state', header: 'Comparison', label: 'Comparison', type: 'status', fill: true, sortable: true, filterable: true, value: i => i.status.replace(/_/g, ' '), cell: i => <div className="max-w-72"><Badge dot tone={i.status === 'reconciled' ? 'success' : i.status.includes('attention') || i.status.includes('exceptions') ? 'warning' : 'neutral'}>{i.status.replace(/_/g, ' ')}</Badge><p className="mt-1 text-xs text-muted">{i.reason}</p></div> },
      ]} />
      <Pagination page={page} pages={Math.max(1, Math.ceil(pipeline.total / 25))} total={pipeline.total} pageSize={25} onPage={setPage} />
    </Card>
    <Modal open={!!review} onClose={() => setReview(null)} title="Review source changes" size="lg" description="Existing financial links are preserved. A replacement is allowed only when the previous expectation has no comparison links."
      footer={<><Button variant="outline" onClick={() => setReview(null)}>Cancel</Button><Button type="submit" form="fz-review-form" loading={reviewSave.isPending}>Save review decision</Button></>}>
      {preview.data?.error && <Notice tone="warning" className="mb-3">{preview.data.error}</Notice>}
      <p className="mb-3 text-xs text-muted">Stored account: {accountName(review?.account_id) ?? 'Not mapped'} · Current account: {accountName(preview.data?.account_id) ?? 'Unavailable'}</p>
      <div className="mb-4 grid gap-3 sm:grid-cols-2"><div className="rounded-lg border border-line bg-surface-2/50 p-3"><p className="eyebrow mb-2">Stored expectation</p><pre className="whitespace-pre-wrap break-all text-xs font-mono text-ink">{JSON.stringify(preview.data?.existing, null, 2)}</pre></div><div className="rounded-lg border border-line bg-surface-2/50 p-3"><p className="eyebrow mb-2">Current source</p><pre className="whitespace-pre-wrap break-all text-xs font-mono text-ink">{JSON.stringify(preview.data?.current, null, 2)}</pre></div></div>
      <form id="fz-review-form" onSubmit={e => { e.preventDefault(); reviewSave.mutate(undefined); }} className="space-y-3"><Field label="Decision" htmlFor="fz-review-decision"><Select id="fz-review-decision" value={decision} onChange={e => setDecision(e.target.value as typeof decision)}><option value="retain">Retain existing figures; pause comparison</option><option value="replace_unmatched">Accept current source for an unmatched expectation</option><option value="cancel">Cancel this expectation locally</option></Select></Field><Field label="Review reason" htmlFor="fz-review-reason"><Textarea id="fz-review-reason" required minLength={3} value={reviewReason} onChange={e => setReviewReason(e.target.value)} /></Field></form>
    </Modal>
  </div>;
}
