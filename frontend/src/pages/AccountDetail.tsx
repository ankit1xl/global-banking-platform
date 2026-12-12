/* featureos:table-standard-format1@1.8.2 */
import { BankSpecificLogin } from '@/features/accounts/BankSpecificLogin';
import { BrowserBankConnection } from '@/features/accounts/BrowserBankConnection';
import { StatementScreenshots } from '@/features/statements/StatementScreenshots';
import { EditAccountModal } from '@/features/accounts/EditAccountModal';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, FileText, History, Pencil, PlugZap, RefreshCw, Scale, Settings2, ShieldCheck, Trash2, Unplug, Upload, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Card, CardHeader, DemoBadge, Field, Initials, Select, StatusBadge } from '@/components/ui/primitives';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { ActionMenu } from '@/components/ui/Menu';
import { AutomationActions, AutomationSummary } from '@/features/accounts/AutomationControls';
import { MonitoringControls } from '@/features/accounts/MonitoringControls';
import { BankObservation } from '@/features/accounts/BankObservation';
import { AutomaticBankChecks } from '@/features/accounts/AutomaticBankChecks';
import { ConnectionSetupModal } from '@/features/accounts/ConnectionSetupModal';
import { ConfirmDialog } from '@/components/ui/Modal';
import { KeyValue, MetricCard, Notice, PageHeader } from '@/components/ui/layout';
import { CardsSkeleton, ErrorState, TableSkeleton } from '@/components/ui/States';
import { Money } from '@/components/Money';
import { UploadStatementModal } from '@/features/statements/UploadStatementModal';
import { useAction } from '@/hooks/useMutationToast';
import { accountsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import type { BalanceType } from '@/types/api';
import { date, dateTime, relative } from '@/utils/format';
import { BALANCE_LABELS, JOB_LABELS, METHOD_LABELS } from '@/utils/status';

const ORDER: BalanceType[] = ['available', 'ledger', 'current', 'statement_opening', 'statement_closing', 'reported'];

export default function AccountDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const [edit, setEdit] = useState(false);
  const [upload, setUpload] = useState(false);
  const [confirm, setConfirm] = useState<null | 'delete' | 'disconnect'>(null);
  const [params, setParams] = useSearchParams();
  const [connectOpen, setConnectOpen] = useState(params.get('connect') === '1');
  const [histPage, setHistPage] = useState(1);
  useEffect(() => { if (params.get('connect') === '1') { setConnectOpen(true); params.delete('connect'); setParams(params, { replace: true }); } },
    [params, setParams]);
  const history = useQuery({ queryKey: ['sync-history', id, histPage], refetchInterval: 15_000,
    queryFn: () => accountsApi.syncHistory(id, { page: histPage, page_size: 10 }) });
  const q = useQuery({ queryKey: ['account', id], queryFn: () => accountsApi.get(id), refetchInterval: 20_000 });
  const inv = [['account', id], ['accounts'], ['analytics']];
  const check = useAction((cid: string) => accountsApi.check(cid), { invalidate: inv, success: (c) => `Connection status: ${c.status.replace('_', ' ')}` });
  const disconnect = useAction((cid: string) => accountsApi.disconnect(cid), { invalidate: inv, success: 'Disconnected', onSuccess: () => setConfirm(null) });
  const reconnect = useAction((cid: string) => accountsApi.reconnect(cid), { invalidate: inv, success: 'Reconnected' });
  const scenario = useAction(({ cid, s }: { cid: string; s: string }) => accountsApi.demoScenario(cid, s), { invalidate: inv, success: 'Demo scenario updated' });
  const remove = useAction(() => accountsApi.remove(id), { invalidate: [['accounts']], success: 'Account removed',
    onSuccess: () => navigate('/accounts') });

  if (q.isError) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  if (!q.data) return <div className="space-y-4"><CardsSkeleton /><Card padded={false}><TableSkeleton /></Card></div>;
  const a = q.data;
  const c = a.connection;
  const primary = ORDER.filter((t) => a.balances[t]).map((t) => a.balances[t]!)[0];
  const flow = a.stats?.cash_flow_30d;

  return (
    <>
      <PageHeader
        title={<span className="flex flex-wrap items-center gap-2.5"><Initials name={a.institution.name} size="lg" />{a.nickname}</span>}
        badge={<span className="flex flex-wrap items-center gap-1.5"><DemoBadge show={a.is_demo} /><StatusBadge status={a.connection_health} />{c?.environment === 'sandbox' && <StatusBadge status="sandbox" />}</span>}
        subtitle={`${a.institution.name} · ${a.account_number_masked} · ${a.account_type.replace('_', ' ')} · ${a.currency}`}
        actions={<>
          {can('statements:write') && <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => setUpload(true)}>Upload statement (fallback)</Button>}
          {can('connections:manage') && <Button variant="secondary" icon={<Settings2 className="h-4 w-4" />} onClick={() => setConnectOpen(true)}>Connection setup</Button>}
          {can('accounts:write') && <Button variant="outline" icon={<Pencil className="h-4 w-4" />} onClick={() => setEdit(true)}>Edit</Button>}
          <ActionMenu label="More account actions" size="icon" variant="outline" items={[
            { label: 'Transactions', icon: <ArrowLeftRight />, onClick: () => navigate(`/transactions?account_id=${a.id}`) },
            { label: 'Statements', icon: <FileText />, onClick: () => navigate(`/statements?account_id=${a.id}`) },
            { label: 'Balances', icon: <Scale />, onClick: () => navigate(`/balances?account_id=${a.id}`) },
            { label: 'Automation jobs', icon: <History />, onClick: () => navigate(`/automation?account_id=${a.id}`) },
            ...(can('accounts:write') ? [{ label: 'Remove account', icon: <Trash2 />, destructive: true, separator: true, onClick: () => setConfirm('delete') }] : []),
          ]} />
        </>} />

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        <MetricCard label={primary ? BALANCE_LABELS[primary.balance_type] : 'Balance'} tone="brand"
          value={primary ? <Money value={primary.amount} currency={primary.currency} /> : <span className="text-muted text-base font-medium">No verified balance</span>}
          sub={primary ? `As of ${dateTime(primary.as_of)}` : 'Appears after a verified sync or processed statement'} />
        <MetricCard label="Connection" tone={c?.status === 'active' ? 'olive' : 'amber'} value={<StatusBadge status={c?.status ?? 'disconnected'} className="text-[12.5px]" />}
          sub={c ? METHOD_LABELS[c.connection_method ?? ''] ?? c.provider_name : 'Not connected'} icon={<PlugZap />} />
        <MetricCard label="Last successful sync" tone="accent" value={<span className="text-[18px]">{a.last_successful_sync_at ? relative(a.last_successful_sync_at) : 'Never'}</span>}
          sub={a.automation?.next_sync_at ? `Next: ${relative(a.automation.next_sync_at)}` : 'No next sync scheduled'} icon={<RefreshCw />} />
        <MetricCard label="Transactions · statements" value={<span className="num">{a.stats?.transactions ?? 0} <span className="text-muted text-base font-medium">/ {a.stats?.statements ?? 0}</span></span>}
          sub={<Link className="link" to={`/transactions?account_id=${a.id}`}>Open transactions</Link>} icon={<ArrowLeftRight />} />
      </div>

      {a.is_demo && <div className="mb-4"><Notice tone="demo">This account is connected to the Demo Bank Simulator. All balances, transactions and statements are synthetic.</Notice></div>}
      {!a.is_demo&&(a.country_code==='AE'?<BankSpecificLogin key={a.id} account={a}/>:<BrowserBankConnection key={a.id} account={a}/>)}
      <BankObservation accountId={a.id} />
      {can('statements:read') && <StatementScreenshots accountId={a.id} />}
      <AutomaticBankChecks key={a.id} account={a} />
      <MonitoringControls account={a} editable={can('accounts:write')} />
      <details className="mb-4 group">
        <summary className="mb-3 cursor-pointer text-[13px] font-medium text-muted hover:text-ink list-none inline-flex items-center gap-1.5"><Zap className="h-3.5 w-3.5" />Advanced automation status & controls</summary>
        <Card>
          <CardHeader title="Automation" icon={<Zap className="h-4 w-4" />}
            subtitle="Healthy is shown only after a verified synchronisation with live data." action={<AutomationActions account={a} onConnect={() => setConnectOpen(true)} size="sm" />} />
          <AutomationSummary account={a} />
        </Card>
      </details>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Card className="xl:col-span-2">
          <CardHeader title="Balances" subtitle="Each balance type is stored separately with its timestamp and source — a statement closing balance is never shown as a live balance." />
          {a.verified_balance_change && <p className="mb-3 text-[13px] text-muted">Change since previous verified balance: <Money value={a.verified_balance_change.amount} currency={a.currency} className="font-medium text-ink" /> · Previous evidence: {dateTime(a.verified_balance_change.previous_as_of)}</p>}
          <div className="grid grid-cols-1 xs:grid-cols-2 lg:grid-cols-3 gap-3">
            {ORDER.filter((t) => a.balances[t]).map((t) => {
              const b = a.balances[t]!;
              return (
                <div key={t} className="rounded-lg border border-line bg-surface-2/40 p-4">
                  <p className="text-[12px] font-medium text-muted">{BALANCE_LABELS[t]}</p>
                  <Money value={b.amount} currency={b.currency} className="block mt-1 text-lg font-semibold text-ink num" />
                  <p className="mt-1 text-[11.5px] text-muted">As of {dateTime(b.as_of)}</p>
                  <p className="text-[11.5px] text-muted">Source: {b.source_ref ?? b.source}{b.is_demo ? ' (demo)' : ''} · {b.currency}</p>
                  {b.verification_status && <div className="mt-1.5"><StatusBadge status={b.verification_status} /></div>}
                </div>
              );
            })}
            {!ORDER.some((t) => a.balances[t]) && <p className="text-sm text-muted">No balances captured yet. Balances appear only from verified data (a successful sync or a processed statement).</p>}
          </div>
          {flow && (
            <div className="mt-4 grid grid-cols-1 xs:grid-cols-3 gap-3">
              {([['Total credits · 30 d', flow.credits], ['Total debits · 30 d', flow.debits], ['Net cash flow · 30 d', flow.net]] as const).map(([l, v]) => (
                <div key={l} className="rounded-lg bg-surface-2 p-3"><p className="text-[12px] text-muted">{l}</p>
                  <Money value={v} currency={flow.currency} className="font-semibold text-ink num" />
                  <p className="text-[11px] text-muted">{flow.count} transaction(s), {a.currency} only</p></div>
              ))}
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Connection" icon={<PlugZap className="h-4 w-4" />} action={<StatusBadge status={c?.status ?? 'disconnected'} />} />
          {c ? (
            <div className="space-y-4">
              <KeyValue items={[{ label: 'Method', value: METHOD_LABELS[c.connection_method ?? ''] ?? '—' },
                { label: 'Provider', value: c.provider_name }, { label: 'Integration', value: <StatusBadge status={c.integration_status} /> },
                { label: 'Environment', value: <StatusBadge status={c.environment ?? 'unknown'} /> },
                { label: 'Authorisation', value: <StatusBadge status={c.status} /> },
                { label: 'Last check', value: relative(c.last_checked_at) }, { label: 'Last success', value: relative(c.last_success_at) }]} />
              {c.connection_method === 'manual_statement_import' && (
                <Notice tone="warning" title="Manual import only">Nothing is collected automatically for this account.
                  <button type="button" className="link ml-1" onClick={() => setConnectOpen(true)}>Connect the bank</button> to automate it.</Notice>
              )}
              {c.last_error && <Notice tone="warning" title="Last error">{c.last_error}</Notice>}
              {c.is_demo && can('connections:manage') && (
                <Field label="Demo scenario" htmlFor="scn" hint="Simulate provider behaviour">
                  <Select id="scn" defaultValue="" onChange={(e) => e.target.value && scenario.mutate({ cid: c.id, s: e.target.value })}>
                    <option value="" disabled>Choose a scenario…</option><option value="ok">Healthy</option><option value="otp_required">One-time passcode required</option>
                    <option value="provider_down">Provider downtime</option><option value="consent_expired">Consent expired</option><option value="auth_failed">Authentication failed</option>
                  </Select>
                </Field>
              )}
              {can('connections:manage') && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" variant="outline" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={check.isPending}
                    disabled={c.status === 'disconnected'} onClick={() => check.mutate(c.id)}>Check</Button>
                  {c.status === 'disconnected'
                    ? <Button size="sm" variant="outline" icon={<ShieldCheck className="h-3.5 w-3.5" />} onClick={() => reconnect.mutate(c.id)}>Reconnect</Button>
                    : <Button size="sm" variant="outline" icon={<Unplug className="h-3.5 w-3.5" />} onClick={() => setConfirm('disconnect')}>Disconnect</Button>}
                </div>
              )}
            </div>
          ) : <p className="text-sm text-muted">No connection.</p>}
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Card className="xl:col-span-2">
          <CardHeader title="Account details" action={can('accounts:write') && <Button size="sm" variant="ghost" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdit(true)}>Edit</Button>} />
          <KeyValue cols={3} items={[
            { label: 'Bank', value: a.institution.name }, { label: 'Country', value: a.country_code }, { label: 'Currency', value: a.currency },
            { label: 'Account type', value: a.account_type.replace('_', ' ') }, { label: 'Account number', value: a.account_number_masked },
            { label: 'Holder', value: a.holder_name ?? '—' }, { label: 'Statement period', value: a.statement_period },
            { label: 'Last statement', value: date(a.last_statement_date) }, { label: 'Last sync', value: dateTime(a.last_sync_at) },
            { label: 'Low-balance alert', value: a.low_balance_threshold ? <Money value={a.low_balance_threshold} currency={a.currency} /> : 'Off' },
            { label: 'Transactions', value: <Link className="link" to={`/transactions?account_id=${a.id}`}>{a.stats?.transactions ?? 0}</Link> },
            { label: 'Statements', value: <Link className="link" to={`/statements?account_id=${a.id}`}>{a.stats?.statements ?? 0}</Link> },
          ]} />
          {can('accounts:write') && <div className="mt-6 pt-4 border-t border-line flex flex-wrap items-center justify-between gap-3">
            <p className="text-[12.5px] text-muted">Removing archives the account and disconnects it. Financial history is preserved.</p>
            <Button variant="ghost" size="sm" className="text-danger-600 hover:text-danger-700 hover:bg-danger-50 dark:text-red-400 dark:hover:bg-danger-700/20"
              icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setConfirm('delete')}>Remove account</Button></div>}
        </Card>
        <Card>
          <CardHeader title="Recent jobs" action={<Link to={`/automation?account_id=${a.id}`} className="link text-[13px]">All</Link>} />
          <ul className="divide-y divide-line -my-2">
            {(a.recent_jobs ?? []).map((j) => (
              <li key={j.id} className="flex items-start gap-3 py-2.5">
                <div className="min-w-0 flex-1"><p className="text-sm text-ink">{JOB_LABELS[j.job_type] ?? j.job_type}</p>
                  <p className="text-[12px] text-muted truncate">{relative(j.created_at)}{j.error_message ? ` · ${j.error_message}` : ''}</p></div>
                <StatusBadge status={j.status} />
              </li>
            ))}
            {!a.recent_jobs?.length && <li className="py-2 text-sm text-muted">No jobs yet.</li>}
          </ul>
        </Card>
      </div>

      <Card className="mt-4" padded={false}>
        <div id="history" className="p-5 pb-0"><CardHeader title="Synchronisation history" icon={<History className="h-4 w-4" />}
          subtitle="Every attempt with its real outcome — skipped or failed runs are never shown as successful." /></div>
        <DataTable rows={history.data?.items} rowKey={(j) => j.id} loading={history.isLoading} error={history.error} ariaLabel="Synchronisation history"
          toolbar={{ search: false, exportName: 'sync-history', summary: history.data ? `${history.data.total.toLocaleString('en-GB')} run${history.data.total === 1 ? '' : 's'}` : undefined }}
          rowActions={(j) => [{ label: 'Open job details', icon: <History />, onClick: () => navigate(`/automation?job=${j.id}`) }]}
          onRowClick={(j) => navigate(`/automation?job=${j.id}`)} empty={<p className="p-5 text-sm text-muted">No synchronisation has run yet.</p>}
          columns={[
            { key: 't', header: 'Job', type: 'text', mobile: 'title', hideable: false, fill: true, sortable: true, value: (j) => `${JOB_LABELS[j.job_type] ?? j.job_type} ${j.trigger} ${j.created_at}`, cell: (j) => <div><div className="text-ink">{JOB_LABELS[j.job_type] ?? j.job_type}</div>
              <div className="text-[11px] text-muted">{j.trigger} · {dateTime(j.created_at)}</div></div> },
            { key: 's', header: 'Status', type: 'status', mobile: 'meta', sortable: true, filterable: true, value: (j) => j.status, cell: (j) => <StatusBadge status={j.status} /> },
            { key: 'r', header: 'Result', type: 'text', cell: (j) => <span className="text-[12.5px] text-muted">
              {j.error_message ? j.error_message : j.result && typeof j.result === 'object'
                ? (j.result as Record<string, unknown>).skipped ? `Skipped: ${String((j.result as Record<string, unknown>).skipped)}`
                  : Object.entries(j.result as Record<string, unknown>).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(' · ') || '—'
                : '—'}</span> },
            { key: 'a', header: 'Attempts', type: 'text', align: 'right', value: (j) => `${j.attempts}/${j.max_attempts}`, cell: (j) => <span className="num">{j.attempts}/{j.max_attempts}</span> },
          ]} />
        {history.data && history.data.pages > 1 && <Pagination page={histPage} pages={history.data.pages} total={history.data.total} pageSize={10} onPage={setHistPage} />}
      </Card>

      <ConnectionSetupModal account={a} open={connectOpen} onClose={() => setConnectOpen(false)} />
      {edit && <EditAccountModal account={a} onClose={() => setEdit(false)} key={a.id} />}
      <UploadStatementModal open={upload} onClose={() => setUpload(false)} accountId={a.id} />
      <ConfirmDialog open={confirm === 'disconnect'} onClose={() => setConfirm(null)} loading={disconnect.isPending}
        onConfirm={() => c && disconnect.mutate(c.id)} title="Disconnect this bank?" confirmLabel="Disconnect"
        body="Stored provider credentials are wiped and consents revoked. Historical data is kept. You can reconnect later." />
      <ConfirmDialog open={confirm === 'delete'} onClose={() => setConfirm(null)} destructive loading={remove.isPending}
        onConfirm={() => remove.mutate(undefined)} title="Remove account?" confirmLabel="Remove account"
        body="The account is archived and disconnected. Original statements, transactions and audit history are preserved." />
    </>
  );
}
