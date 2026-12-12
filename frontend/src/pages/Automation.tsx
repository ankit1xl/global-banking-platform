/* featureos:table-standard-format1@1.8.2 */
import { TableExport, useTableSelection } from '@/components/ui/TableExport';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CalendarClock, ExternalLink, Globe, History, Play, Plus, ShieldCheck, Workflow, XOctagon } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { DataTable, Pagination, TableToolbar, type Column } from '@/components/ui/DataTable';
import type { Job } from '@/types/api';
import { ConfirmDialog } from '@/components/ui/Modal';
import { MetricCard, Notice, PageHeader, SectionHeader, Tabs } from '@/components/ui/layout';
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

const JOB_TYPES = ['collect_account','open_bank_login','parse_statement','analyse_statement','reconcile_account','balance_email','threshold_email','email_report'];

export default function Automation() {
  const can = useAuth((s) => s.can);
  const [params, setParams] = useSearchParams(); const navigate = useNavigate();
  const tab = params.get('tab') ?? 'overview';
  const [page, setPage] = useState(1);
  const [archived,setArchived]=useState(false);
  const [activityAccount,setActivityAccount]=useState('');
  const [activityFrom,setActivityFrom]=useState('');
  const [activityTo,setActivityTo]=useState('');
  const [jobType,setJobType]=useState('');
  const [status, setStatus] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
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
  const go = (value: string) => { params.set('tab', value); setParams(params); };
  const nextCheck = overview.data?.accounts.map((a)=>a.automation?.next_sync_at).filter((v):v is string=>!!v).sort()[0];
  const lastSuccess = overview.data?.accounts.map((a)=>a.last_successful_sync_at).filter((v):v is string=>!!v).sort().at(-1);
  const authRequired = overview.data?.accounts.filter((a)=>['requires_auth','consent_expired'].includes(a.connection_status ?? '')).length ?? 0;
  const failed24 = overview.data?.jobs_24h?.failed ?? 0;
  const accountPicker = (label: string) => (
    <Select aria-label={label} value={selectedBank} onChange={(e) => setBankId(e.target.value)} className="sm:max-w-sm">
      <option value="">Choose an account</option>{overview.data?.accounts.filter((a) => !a.is_demo).map((a) => <option key={a.id} value={a.id}>{a.nickname}</option>)}
    </Select>);
  const jobColumns: Column<Job>[] = [
    { key: 'time', header: 'Time', type: 'date', hideable: false, value: (j) => j.created_at, cell: (j) => <span className="whitespace-nowrap text-[13px]">{dateTime(j.created_at)}</span> },
    { key: 'account', header: 'Account', mobile: 'title', value: (j) => j.account_name ?? 'Report or system request', cell: (j) => <span className="font-medium text-ink">{j.account_name ?? 'Report or system request'}</span> },
    { key: 'type', header: 'Job type', value: (j) => j.job_type.replaceAll('_',' '), cell: (j) => <span className="capitalize">{j.job_type.replaceAll('_',' ')}</span> },
    { key: 'bank', header: 'Bank', cell: (j) => overview.data?.accounts.find((a)=>a.id === j.account_id)?.institution ?? <span className="text-muted">Not applicable</span> },
    { key: 'rows', header: 'Transactions processed', align: 'right', cell: (j) => typeof j.result?.inserted === 'number' ? String(j.result.inserted) : typeof j.result?.transactions === 'number' ? String(j.result.transactions) : <span className="text-muted">Not reported</span> },
    { key: 'email', header: 'Email status', cell: (j) => j.result?.email_sent === true ? 'Accepted by SMTP' : j.job_type.includes('email') ? j.status === 'failed' ? 'Failed' : j.result?.skipped ? `Skipped: ${String(j.result.skipped)}` : j.status : <span className="text-muted">Not an email job</span> },
    { key: 'approval', header: 'Approval needed', cell: (j) => j.requires_user_action ? <Badge tone="warning">{j.requires_user_action}</Badge> : <span className="text-muted">None reported</span> },
    { key: 'status', header: 'Status', type: 'status', mobile: 'meta', hideable: false, value: (j) => j.status, cell: (j) => <StatusBadge status={j.status} /> },
    { key: 'result', header: 'Result', cell: (j) => <span className="block max-w-[320px] truncate text-[13px] text-muted" title={j.error_message ?? j.progress_message ?? undefined}>{j.error_message ?? j.progress_message ?? (j.status === 'queued' ? 'Waiting to start' : j.status === 'succeeded' ? 'Open details to review the result' : 'Waiting for an update')}</span> },
  ];
  return <>
    <PageHeader title="Automation Center" subtitle="Run now: authorised bank login → statement retrieval → verified import → balance alerts. Bank approval may be required."
      badge={<Badge tone={on ? 'success' : 'neutral'} dot>{on ? 'Automatic checks on' : 'Automatic checks off'}</Badge>}
      actions={can('accounts:write') && <Link to="/accounts?add=1" className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface px-3.5 text-sm font-medium text-ink hover:bg-surface-2 hover:border-line-strong"><Plus className="h-4 w-4" />Add bank / account</Link>} />
    <Tabs value={tab} onChange={go} className="mb-5" tabs={[
      { value: 'overview', label: 'Overview', icon: <Workflow className="h-4 w-4" /> }, { value: 'alerts', label: 'Balance Targets & Alerts', icon: <ShieldCheck className="h-4 w-4" /> },
      { value: 'schedules', label: 'Bank Schedules', icon: <CalendarClock className="h-4 w-4" /> }, { value: 'screenshots', label: 'Saved Bank Screenshots', icon: <Globe className="h-4 w-4" /> }, { value: 'activity', label: 'Recent Activity', icon: <History className="h-4 w-4" /> },
    ]} />
    {['alerts', 'screenshots'].includes(tab) && <div className="mb-4">{accountPicker('Account for this tab')}</div>}
    <section hidden={tab !== 'overview'} className="space-y-5">
      <div className="grid grid-cols-1 xs:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard label="Started schedules" value={started} icon={<CalendarClock />} tone={started ? 'olive' : 'slate'} sub={started ? 'Waiting for their saved times' : 'No automatic checks scheduled'} />
        <MetricCard label="Failed jobs (24h)" value={failed24} icon={<XOctagon />} tone={failed24 ? 'red' : 'slate'} sub={failed24 ? 'Open Recent Activity to review' : 'No failures recorded'} />
        <MetricCard label="Authentication required" value={authRequired} icon={<AlertTriangle />} tone={authRequired ? 'amber' : 'slate'} sub={authRequired ? 'Bank approval pending' : 'All connections authorised'} />
        <MetricCard label="Next scheduled check" value={<span className="text-lg">{nextCheck ? dateTime(nextCheck) : 'No execution scheduled'}</span>} icon={<Play />} tone="brand"
          sub={`Last successful check: ${lastSuccess ? dateTime(lastSuccess) : 'none recorded'}`} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" icon={<CalendarClock className="h-4 w-4" />} onClick={()=>go('schedules')}>Create schedule</Button>
        <Button variant="secondary" size="sm" icon={<History className="h-4 w-4" />} onClick={()=>go('activity')}>View history</Button>
      </div>
      {can('connections:manage') && <Card><CardHeader icon={<Globe className="h-4 w-4" />} title="Open bank browser now" subtitle="Run now starts your saved statement and balance workflow. Complete bank login in the visible bank window." />
        <div className="flex flex-col sm:flex-row gap-3">
          <Select aria-label="Bank account to open" value={selectedBank} onChange={(e) => setBankId(e.target.value)}>
            <option value="">Choose your bank account</option>{overview.data?.accounts.filter((a) => !a.is_demo).map((a) => <option key={a.id} value={a.id}>{a.nickname} · {a.account_number_masked}</option>)}
          </Select>
          {can('automation:manage') && <Button icon={<Play className="h-4 w-4" />} loading={runNow.isPending} disabled={!selectedBank} onClick={() => runNow.mutate(undefined)}>Run now</Button>}
          <Button variant="outline" loading={openBrowser.isPending} disabled={!selectedBank || overview.isLoading || ['queued', 'running'].includes(browserJob.data?.status ?? '')}
            onClick={() => openBrowser.mutate(undefined)}>Open bank browser now</Button>
        </div>
        <p className="text-[13px] text-muted mt-3">Start in the schedule table waits for the saved time. This button opens the bank window now. Password, QR and OTP approval stay on the official bank page.</p>
        {runNow.error && <Notice tone="danger" className="mt-3">{runNow.error.message}</Notice>}
        {openBrowser.error && <Notice tone="danger" className="mt-3">{openBrowser.error.message}</Notice>}
        {browserJob.data && <div className="mt-4 rounded-lg border border-line bg-surface-2/60 p-3 flex flex-wrap items-center gap-3"><StatusBadge status={browserJob.data.status} /><p className="text-sm flex-1 min-w-[200px]">{browserJob.data.error_message || browserJob.data.progress_message || 'Waiting for the bank browser worker.'}</p>
          <Button size="sm" variant="outline" onClick={() => setParams({ job: browserJob.data.id })}>View request details</Button></div>}
      </Card>}
      <Card><div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><Badge tone={started ? 'success' : 'neutral'} dot>{started ? `${started} schedule(s) started` : 'No automatic checks scheduled'}</Badge>
          <p className="text-[13px] text-muted mt-2">{started ? 'Started schedules wait for their saved times. A scheduled check is different from a bank sync currently running.' : 'Save a schedule, review it, then click Start. No bank login starts just from saving.'}</p></div>
        {on && can('automation:manage') && <Button variant="outline" size="sm" onClick={() => setConfirm('stop')}>Stop all automatic checks</Button>}
      </div><ol className="mt-4 grid gap-3 sm:grid-cols-3">
        {['Choose accounts and time', 'Save — the schedule stays stopped', 'Click Start when ready'].map((step, i) => <li key={step} className="flex items-start gap-3 rounded-lg border border-line bg-surface-2/50 p-3 text-[13px]"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-700 text-[11px] font-semibold text-white dark:bg-brand-500">{i + 1}</span><span className="pt-0.5">{step}</span></li>)}
      </ol></Card>
      <Notice>Keep this computer and the backend running for scheduled checks. If the bank asks for a password, QR approval, OTP or CAPTCHA, complete it in the official bank window. A saved schedule is not proof of a successful bank sync.</Notice>
      <Card padded={false}>
        <div className="px-5 pt-5"><SectionHeader title="Bank connections and last results" subtitle="Connection status, last successful check and next scheduled check per account." /></div>
        <DataTable rows={overview.data?.accounts} loading={overview.isLoading} rowKey={(a) => a.id} ariaLabel="Bank connections and last results"
          toolbar={{ search: { placeholder: 'Search accounts' }, exportName: 'bank-connections' }} pageSize={20} columns={[
          { key: 'account', header: 'Account', mobile: 'title', sortable: true, value: (a) => a.nickname, cell: (a) => <Link className="link" to={`/accounts/${a.id}`}>{a.nickname}</Link> },
          { key: 'bank', header: 'Bank', filterable: true, sortable: true, value: (a) => a.institution, cell: (a) => a.institution },
          { key: 'status', header: 'Connection', type: 'status', mobile: 'meta', filterable: true, value: (a) => a.connection_status ?? 'disconnected', cell: (a) => <div><StatusBadge status={a.connection_status ?? 'disconnected'} />{a.automation?.reason && <p className="text-xs text-muted mt-1 max-w-[280px]">{a.automation.reason}</p>}</div> },
          { key: 'last', header: 'Last successful check', type: 'date', sortable: true, value: (a) => a.last_successful_sync_at ?? '', cell: (a) => a.last_successful_sync_at ? dateTime(a.last_successful_sync_at) : <span className="text-muted">Not synced</span> },
          { key: 'next', header: 'Next check', type: 'date', sortable: true, value: (a) => a.automation?.next_sync_at ?? '', cell: (a) => a.automation?.next_sync_at ? dateTime(a.automation.next_sync_at) : <span className="text-muted">No started schedule</span> },
        ]} rowActions={(a) => [
          { label: 'Open account', icon: <ExternalLink />, onClick: () => navigate(`/accounts/${a.id}`) },
          { label: 'Connection setup', icon: <Workflow />, hint: 'Change how this account connects', onClick: () => navigate(`/accounts/${a.id}?connect=1`) },
        ]} />
      </Card>
    </section>
    <section hidden={tab !== 'alerts'}>
      {!account.data && <Card className="text-sm text-muted">Choose an account to review its verified balance, targets and alert settings.</Card>}
      {account.data && <MonitoringControls key={account.data.id} account={account.data} editable={can('accounts:write')} />}
    </section>
    <section hidden={tab !== 'schedules'}><NamedSchedules kind="automation" /></section>
    <section hidden={tab !== 'screenshots'} className="space-y-4">
      {!selectedBank && <Card className="text-sm text-muted">Choose an account to view captured bank evidence. No screenshots are fabricated.</Card>}
      <Notice>Only permitted bank statement/balance screens are shown. Uploaded statements and PDF page previews are separate documents. Access is protected. Retention: evidence stays with its records; no automatic screenshot deletion is configured.</Notice>
      {selectedBank && can('accounts:read') && <BankObservation key={`observation-${selectedBank}`} accountId={selectedBank} />}
      {selectedBank && can('statements:read') && <StatementScreenshots key={`statements-${selectedBank}`} accountId={selectedBank} />}
    </section>
    <section hidden={tab !== 'activity'}>
      <Card padded={false}>
        <div className="px-5 pt-5"><SectionHeader title="Recent activity" subtitle="Actual requests and results from your accounts. Click a row for logs, screenshots and actions." /></div>
        <TableToolbar columns={jobColumns} hiddenColumns={hidden} onHiddenColumns={setHidden} summary={jobs.data ? `${jobs.data.total} job(s)` : undefined}
          filters={<>
            <Select aria-label="Filter activity" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-auto min-w-[160px]">
              <option value="">All activity</option><option value="running,queued,retry_scheduled">In progress</option><option value="awaiting_user">Needs your approval</option><option value="failed">Failed</option><option value="succeeded">Completed</option>
            </Select>
            <Select aria-label="Activity account" value={activityAccount} onChange={(e)=>{setActivityAccount(e.target.value);setPage(1);}} className="w-auto min-w-[160px]"><option value="">All accounts</option>{overview.data?.accounts.map((a)=><option key={a.id} value={a.id}>{a.institution} · {a.nickname}</option>)}</Select>
            <Select aria-label="Activity job type" value={jobType} onChange={(e)=>{setJobType(e.target.value);setPage(1);}} className="w-auto min-w-[150px]"><option value="">All job types</option>{JOB_TYPES.map((v)=><option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</Select>
          </>}
          advanced={<div className="grid gap-3 sm:grid-cols-2 lg:max-w-md">
            <label className="text-[12.5px] text-muted">From<Input aria-label="Activity from date" type="date" value={activityFrom} onChange={(e)=>{setActivityFrom(e.target.value);setPage(1);}} className="mt-1" /></label>
            <label className="text-[12.5px] text-muted">To<Input aria-label="Activity to date" type="date" value={activityTo} onChange={(e)=>{setActivityTo(e.target.value);setPage(1);}} className="mt-1" /></label>
          </div>} />
        <TableExport resource="jobs" filters={activityFilters} total={jobs.data?.total ?? 0} selection={selection} archived={archived} onArchiveViewChange={setArchived} onChanged={()=>void jobs.refetch()} />
        <DataTable selectable selected={selection.tableSelected} onSelect={selection.onSelect} rows={jobs.data?.items} loading={jobs.isLoading} error={jobs.error} rowKey={(j) => j.id} onRowClick={(j) => setParams({ job: j.id })} hiddenColumns={hidden} columns={jobColumns} ariaLabel="Recent activity"
          rowActions={(j) => [{ label: 'View details', icon: <History />, hint: 'Logs, screenshots and actions', onClick: () => setParams({ job: j.id }) }]} />
        {jobs.data && <Pagination page={page} pages={jobs.data.pages} total={jobs.data.total} pageSize={15} onPage={setPage} />}
        {can('automation:manage') && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3"><p className="text-[12.5px] text-muted">Re-queue every failed request. Bank authentication may be required again.</p><Button size="sm" variant="outline" onClick={() => setConfirm('retry')}>Retry failed jobs</Button></div>}
      </Card>
    </section>
    <JobDetailModal jobId={params.get('job')} onClose={() => { params.delete('job'); setParams(params); }} />
    <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} loading={action.isPending} onConfirm={() => action.mutate(undefined)}
      title={confirm === 'retry' ? 'Retry failed requests?' : 'Stop all automatic checks?'} confirmLabel={confirm === 'retry' ? 'Retry requests' : 'Stop automatic checks'}
      body={confirm === 'retry' ? 'This may start bank requests again. Continue only when you are ready to complete bank authentication.' : 'Future automatic checks will stop. Requests that have already started may finish safely.'} />
  </>;
}
