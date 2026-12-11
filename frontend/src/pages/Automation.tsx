import { TableExport, useTableSelection } from '@/components/ui/TableExport';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { ConfirmDialog } from '@/components/ui/Modal';
import { Notice, PageHeader, Tabs, StatCard } from '@/components/ui/layout';
import { ErrorState } from '@/components/ui/States';
import { BankObservation } from '@/features/accounts/BankObservation';
import { StatementScreenshots } from '@/features/statements/StatementScreenshots';
import { MonitoringControls } from '@/features/accounts/MonitoringControls';
import { NamedSchedules } from '@/features/automation/NamedSchedules';
import { JobDetailModal } from '@/features/automation/JobDetailModal';
import { useAction } from '@/hooks/useMutationToast';
import { accountsApi, automationApi, browserBankingApi } from '@/services/api';
import { request } from '@/services/http';
import { useAuth } from '@/stores/auth';
import { dateTime } from '@/utils/format';

export default function Automation() {
  const can = useAuth((s) => s.can);
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'overview';
  const [page, setPage] = useState(1);
  const [archived,setArchived]=useState(false);
  const [activityAccount,setActivityAccount]=useState('');
  const [activityFrom,setActivityFrom]=useState('');
  const [activityTo,setActivityTo]=useState('');
  const [jobType,setJobType]=useState('');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<'stop' | 'retry' | null>(null);
  const [bankId, setBankId] = useState('');
  const [manualJob, setManualJob] = useState<string | null>(null);
  const overview = useQuery({ queryKey: ['automation'], queryFn: automationApi.overview, refetchInterval: 2000 });
  const schedules = useQuery({ queryKey: ['named-schedules', 'automation'], queryFn: () => request<{enabled: boolean; paused: boolean}[]>('/schedules/automation'), refetchInterval: 5000 });
  const jobs = useQuery({ queryKey: ['jobs', 'simple', page, archived, status, activityAccount, activityFrom, activityTo, jobType], queryFn: () => automationApi.jobs({ page, page_size: 15, archived, status: status || undefined, account_id: activityAccount || undefined, date_from: activityFrom || undefined, date_to: activityTo || undefined, job_type: jobType || undefined }), refetchInterval: 2000 });
  const activityFilters={status:status||undefined,account_id:activityAccount||undefined,date_from:activityFrom||undefined,date_to:activityTo||undefined,job_type:jobType||undefined};
  const selection=useTableSelection(JSON.stringify({...activityFilters,archived}),jobs.data?.items);
  const selectedBank = bankId || params.get('account_id') || (overview.data?.accounts.length === 1 ? overview.data.accounts[0].id : '');
  const account = useQuery({ queryKey: ['account', selectedBank], queryFn: () => accountsApi.get(selectedBank), enabled: !!selectedBank && can('accounts:read') });
  const browserJob = useQuery({ queryKey: ['manual-bank-job', manualJob], queryFn: () => automationApi.job(manualJob!), enabled: !!manualJob,
    refetchInterval: (q) => ['queued', 'running', 'retry_scheduled'].includes(q.state.data?.status ?? '') ? 2000 : false });
  const openBrowser = useAction(async () => {
    if (!selectedBank) throw new Error('Choose a bank account first.');
    const bank = await browserBankingApi.status(selectedBank);
    if (!bank.enabled) throw new Error('The local bank browser is disabled. Enable it on this computer first.');
    if (!bank.profile_key) throw new Error('Open the account connection settings and choose its official bank website first.');
    return browserBankingApi.start(selectedBank, { profile_key: bank.profile_key, login_only: true, qr_login: bank.preferred_login_method === 'qr' });
  }, { success: 'Bank browser request queued. Complete login in the bank window.',
    invalidate: [['automation'], ['jobs'], ['manual-bank-job']], onSuccess: (result) => setManualJob(result.job_id) });
  const runNow = useAction(async () => {
    if (!selectedBank) throw new Error('Choose a bank account first.');
    return automationApi.runNow([selectedBank]);
  }, { success: (result) => result.message ?? "Bank check queued", invalidate: [['automation'], ['jobs']] });
  const action = useAction(async () => { if (confirm === 'retry') await automationApi.retryFailed(); else await automationApi.master(false); },
    { success: () => confirm === 'retry' ? 'Failed jobs queued for retry' : 'Automatic checks stopped', invalidate: [['automation'], ['named-schedules'], ['jobs']], onSuccess: () => setConfirm(null) });
  if (overview.isError) return <Card><ErrorState error={overview.error} onRetry={() => overview.refetch()} /></Card>;
  const s = overview.data?.settings;
  const on = !!s?.master_enabled && !s.paused;
  const started = on ? schedules.data?.filter((schedule) => schedule.enabled && !schedule.paused).length ?? 0 : 0;
  return <>
    <PageHeader actions={can('accounts:write') && <Link className="link" to="/accounts?add=1">+ Add bank / account</Link>} title="Automatic bank checks" subtitle="Run now: authorised bank login ? statement retrieval ? verified import ? balance alerts. Bank approval may be required." />
    <Tabs value={tab} onChange={(value) => { params.set('tab', value); setParams(params); }} tabs={[
      { value: 'overview', label: 'Overview' }, { value: 'alerts', label: 'Balance Targets & Alerts' },
      { value: 'schedules', label: 'Bank Schedules' }, { value: 'screenshots', label: 'Saved Bank Screenshots' }, { value: 'activity', label: 'Recent Activity' },
    ]} />
    {['alerts', 'screenshots'].includes(tab) && <div className="my-4"><Select aria-label="Account for this tab" value={selectedBank} onChange={(e) => setBankId(e.target.value)}><option value="">Choose an account</option>{overview.data?.accounts.filter((a) => !a.is_demo).map((a) => <option key={a.id} value={a.id}>{a.nickname}</option>)}</Select></div>}
    <section hidden={tab !== 'overview'} className="mt-4">
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-4"><StatCard label="Started schedules" value={started} /><StatCard label="Failed jobs (24h)" value={overview.data?.jobs_24h?.failed ?? 0} /><StatCard label="Authentication required" value={overview.data?.accounts.filter((a)=>['requires_auth','consent_expired'].includes(a.connection_status ?? '')).length ?? 0} /><StatCard label="Next scheduled check" value={overview.data?.accounts.map((a)=>a.automation?.next_sync_at).filter((v):v is string=>!!v).sort()[0] ? dateTime(overview.data!.accounts.map((a)=>a.automation?.next_sync_at).filter((v):v is string=>!!v).sort()[0]) : 'No execution scheduled'} /></div>
    <div className="flex flex-wrap gap-3 mb-4"><Button variant="outline" onClick={()=>{params.set('tab','schedules');setParams(params);}}>Create schedule</Button><Button variant="outline" onClick={()=>{params.set('tab','activity');setParams(params);}}>View history</Button><p className="text-xs text-muted self-center">Last successful bank check: {overview.data?.accounts.map((a)=>a.last_successful_sync_at).filter((v):v is string=>!!v).sort().at(-1) ? dateTime(overview.data!.accounts.map((a)=>a.last_successful_sync_at).filter((v):v is string=>!!v).sort().at(-1)) : 'No successful bank check recorded'}</p></div>
    {can('connections:manage') && <Card className="mb-4"><CardHeader title="Open bank browser now" subtitle="Run now starts your saved statement and balance workflow. Complete bank login in the visible bank window." />
      <div className="flex flex-col sm:flex-row gap-3">
        <Select aria-label="Bank account to open" value={selectedBank} onChange={(e) => setBankId(e.target.value)}>
          <option value="">Choose your bank account</option>{overview.data?.accounts.filter((a) => !a.is_demo).map((a) => <option key={a.id} value={a.id}>{a.nickname} · {a.account_number_masked}</option>)}
        </Select>
        {can('automation:manage') && <Button loading={runNow.isPending} disabled={!selectedBank} onClick={() => runNow.mutate(undefined)}>Run now</Button>}
        <Button variant="outline" loading={openBrowser.isPending} disabled={!selectedBank || overview.isLoading || ['queued', 'running'].includes(browserJob.data?.status ?? '')}
          onClick={() => openBrowser.mutate(undefined)}>Open bank browser now</Button>
      </div>
      <p className="text-sm text-muted mt-3">Start in the schedule table waits for the saved time. This button opens the bank window now. Password, QR and OTP approval stay on the official bank page.</p>
      {runNow.error && <Notice tone="danger">{runNow.error.message}</Notice>}
      {openBrowser.error && <Notice tone="danger">{openBrowser.error.message}</Notice>}
      {browserJob.data && <div className="mt-3"><StatusBadge status={browserJob.data.status} /><p className="text-sm mt-2">{browserJob.data.error_message || browserJob.data.progress_message || 'Waiting for the bank browser worker.'}</p>
        <Button className="mt-2" size="sm" variant="outline" onClick={() => setParams({ job: browserJob.data.id })}>View request details</Button></div>}
    </Card>}
    <Card className="mb-4"><div className="flex flex-wrap items-center justify-between gap-3">
      <div><Badge tone={started ? 'success' : 'neutral'}>{started ? `${started} schedule(s) started` : 'No automatic checks scheduled'}</Badge>
        <p className="text-sm text-muted mt-2">{started ? 'Started schedules wait for their saved times. A scheduled check is different from a bank sync currently running.' : 'Save a schedule, review it, then click Start. No bank login starts just from saving.'}</p></div>
      {on && can('automation:manage') && <Button variant="outline" onClick={() => setConfirm('stop')}>Stop all automatic checks</Button>}
    </div><div className="mt-4 grid gap-3 sm:grid-cols-3">
      {['1. Choose accounts and time', '2. Save — the schedule stays stopped', '3. Click Start when ready'].map((step) => <p key={step} className="rounded-xl border border-line p-3 text-sm">{step}</p>)}
    </div></Card>
    </section>
    <section hidden={tab !== 'alerts'}>
    {!account.data && <Card className="mt-4">Choose an account to review its verified balance, targets and alert settings.</Card>}
    {account.data && <MonitoringControls key={account.data.id} account={account.data} editable={can('accounts:write')} />}
    </section>
    <section hidden={tab !== 'schedules'} className="mt-4"><NamedSchedules kind="automation" /></section>
    <section hidden={tab !== 'screenshots'} className="mt-4">
    {!selectedBank && <Card>Choose an account to view captured bank evidence. No screenshots are fabricated.</Card>}
    <Notice>Only permitted bank statement/balance screens are shown. Uploaded statements and PDF page previews are separate documents. Access is protected. Retention: evidence stays with its records; no automatic screenshot deletion is configured.</Notice>
    {selectedBank && can('accounts:read') && <BankObservation key={`observation-${selectedBank}`} accountId={selectedBank} />}
    {selectedBank && can('statements:read') && <StatementScreenshots key={`statements-${selectedBank}`} accountId={selectedBank} />}
    </section>
    <section hidden={tab !== 'overview'}>
    <Notice>Keep this computer and the backend running for scheduled checks. If the bank asks for a password, QR approval, OTP or CAPTCHA, complete it in the official bank window. A saved schedule is not proof of a successful bank sync.</Notice>
    <details className="mt-4 rounded-xl border border-line bg-surface p-4"><summary className="cursor-pointer text-sm font-medium">Bank connections and last results</summary>
      <div className="mt-4"><DataTable rows={overview.data?.accounts} rowKey={(a) => a.id} columns={[
        { key: 'account', header: 'Account', cell: (a) => <Link className="link" to={`/accounts/${a.id}`}>{a.nickname}</Link> },
        { key: 'status', header: 'Connection', cell: (a) => <div><StatusBadge status={a.connection_status ?? 'disconnected'} /><p className="text-xs text-muted mt-1">{a.automation?.reason}</p></div> },
        { key: 'last', header: 'Last successful check', cell: (a) => a.last_successful_sync_at ? dateTime(a.last_successful_sync_at) : 'Not synced' },
        { key: 'next', header: 'Next check', cell: (a) => a.automation?.next_sync_at ? dateTime(a.automation.next_sync_at) : 'No started schedule' },
        { key: 'manage', header: 'Action', cell: (a) => <Link className="link" to={`/accounts/${a.id}?connect=1`}>Open account</Link> },
      ]} /></div>
    </details>
    </section>
    <section hidden={tab !== 'activity'}>
    <Card className="mt-4" padded={false}><div className="p-4"><CardHeader title="Recent activity" subtitle="Actual requests and results from your accounts" action={
      <Select aria-label="Filter activity" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
        <option value="">All activity</option><option value="running,queued,retry_scheduled">In progress</option><option value="awaiting_user">Needs your approval</option><option value="failed">Failed</option><option value="succeeded">Completed</option>
      </Select>} /></div>
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3 px-4 pb-4"><Select aria-label="Activity account" value={activityAccount} onChange={(e)=>{setActivityAccount(e.target.value);setPage(1);}}><option value="">All accounts</option>{overview.data?.accounts.map((a)=><option key={a.id} value={a.id}>{a.institution} ? {a.nickname}</option>)}</Select><Select aria-label="Activity job type" value={jobType} onChange={(e)=>{setJobType(e.target.value);setPage(1);}}><option value="">All job types</option>{['collect_account','open_bank_login','parse_statement','analyse_statement','reconcile_account','balance_email','threshold_email','email_report'].map((v)=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</Select><Input aria-label="Activity from date" type="date" value={activityFrom} onChange={(e)=>{setActivityFrom(e.target.value);setPage(1);}} /><Input aria-label="Activity to date" type="date" value={activityTo} onChange={(e)=>{setActivityTo(e.target.value);setPage(1);}} /></div>
      <TableExport resource="jobs" filters={activityFilters} total={jobs.data?.total ?? 0} selection={selection} archived={archived} onArchiveViewChange={setArchived} onChanged={()=>void jobs.refetch()} /><DataTable selectable selected={selection.tableSelected} onSelect={selection.onSelect} rows={jobs.data?.items} loading={jobs.isLoading} error={jobs.error} rowKey={(j) => j.id} onRowClick={(j) => setParams({ job: j.id })} columns={[
        { key: 'time', header: 'Time', cell: (j) => dateTime(j.created_at) },
        { key: 'account', header: 'Account', cell: (j) => j.account_name ?? 'Report or system request' },
        { key: 'type', header: 'Job type', cell: (j) => j.job_type.replaceAll('_',' ') },
        { key: 'bank', header: 'Bank', cell: (j) => overview.data?.accounts.find((a)=>a.id === j.account_id)?.institution ?? 'Not applicable' },
        { key: 'rows', header: 'Transactions processed', cell: (j) => typeof j.result?.inserted === 'number' ? String(j.result.inserted) : typeof j.result?.transactions === 'number' ? String(j.result.transactions) : 'Not reported' },
        { key: 'email', header: 'Email status', cell: (j) => j.result?.email_sent === true ? 'Accepted by SMTP' : j.job_type.includes('email') ? j.status === 'failed' ? 'Failed' : j.result?.skipped ? `Skipped: ${String(j.result.skipped)}` : j.status : 'Not an email job' },
        { key: 'approval', header: 'Approval needed', cell: (j) => j.requires_user_action ?? 'None reported' },
        { key: 'status', header: 'Status', cell: (j) => <StatusBadge status={j.status} /> },
        { key: 'result', header: 'Result', cell: (j) => j.error_message ?? j.progress_message ?? (j.status === 'queued' ? 'Waiting to start' : j.status === 'succeeded' ? 'Open details to review the result' : 'Waiting for an update') },
      ]} />
      {jobs.data && <Pagination page={page} pages={jobs.data.pages} total={jobs.data.total} pageSize={15} onPage={setPage} />}
      {can('automation:manage') && <details className="p-4 border-t border-line"><summary className="cursor-pointer text-sm text-muted">More actions</summary><Button className="mt-3" variant="outline" onClick={() => setConfirm('retry')}>Retry failed jobs</Button></details>}
    </Card>
    </section>
    <JobDetailModal jobId={params.get('job')} onClose={() => { params.delete('job'); setParams(params); }} />
    <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} loading={action.isPending} onConfirm={() => action.mutate(undefined)}
      title={confirm === 'retry' ? 'Retry failed requests?' : 'Stop all automatic checks?'} confirmLabel={confirm === 'retry' ? 'Retry requests' : 'Stop automatic checks'}
      body={confirm === 'retry' ? 'This may start bank requests again. Continue only when you are ready to complete bank authentication.' : 'Future automatic checks will stop. Requests that have already started may finish safely.'} />
  </>;
}
