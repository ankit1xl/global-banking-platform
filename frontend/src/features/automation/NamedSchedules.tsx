/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CalendarClock, History, Pencil, Play, PlayCircle, Plus, Square, Trash2, FileSearch } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Field, Input, Select, StatusBadge, Toggle } from '@/components/ui/primitives';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/States';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { accountsApi, automationApi, reportsApi } from '@/services/api';
import { request, download } from '@/services/http';
import { useAuth } from '@/stores/auth';
import type { Job } from '@/types/api';
import { JobDetailModal } from './JobDetailModal';

interface Configuration {
  name: string; account_ids: string[]; country: string; timezone: string; frequency: string;
  start_date: string; start_time: string; end_date: string | null; weekdays: number[]; month_day: number;
  cron: string; window_start: string | null; window_end: string | null; enabled: boolean; paused: boolean;
  max_attempts: number; retry_delay_seconds: number; timeout_seconds: number; report_type: string; file_format: string;
  recipients: string[]; cc: string[]; date_from: string | null; date_to: string | null;
}
interface Schedule extends Configuration { id: string; next_run_at: string | null; last_run_at: string | null }
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
const initial = (): Configuration => ({ name: '', account_ids: [], country: 'IN', timezone: 'Asia/Kolkata', frequency: 'daily',
  start_date: today(), start_time: '08:00', end_date: null, weekdays: [0], month_day: 1, cron: '0 8 * * *',
  window_start: null, window_end: null, enabled: false, paused: false, max_attempts: 4, retry_delay_seconds: 60,
  timeout_seconds: 900, report_type: 'daily', file_format: 'pdf', recipients: [], cc: [], date_from: null, date_to: null });
/** Send validated configuration fields only, never row metadata. */
function configuration(value: Configuration): Configuration {
  return Object.fromEntries(Object.keys(initial()).map((key) => [key, value[key as keyof Configuration] ?? initial()[key as keyof Configuration]])) as unknown as Configuration;
}
const frequencies = [['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['15_minutes', 'Every 15 minutes'],
  ['30_minutes', 'Every 30 minutes'], ['hourly', 'Every hour'], ['6_hours', 'Every 6 hours'], ['custom', 'Custom cron (advanced)']];
const local = (stamp: string | null, tz: string) => stamp ? new Date(stamp).toLocaleString('en-GB', { timeZone: tz }) : 'Not scheduled';

export function NamedSchedules({ kind }: { kind: 'automation' | 'report' }) {
  const isBank = kind === 'automation';
  const can = useAuth((s) => s.can);
  const editable = can(isBank ? 'automation:manage' : 'reports:write');
  const base = `/schedules/${kind}`;
  const list = useQuery({ queryKey: ['named-schedules', kind], queryFn: () => request<Schedule[]>(base), refetchInterval: isBank ? 5000 : 30000 });
  const overview = useQuery({ queryKey: ['automation'], queryFn: automationApi.overview, enabled: isBank && can('automation:read') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list({ demo: false }) });
  const options = useQuery({ queryKey: ['schedule-options'], queryFn: () => request<{ countries: { code: string; name: string; timezones: string[] }[] }>('/schedule-options') });
  const types = useQuery({ queryKey: ['report-types'], queryFn: reportsApi.types, enabled: !isBank });
  const [form, setForm] = useState<Configuration | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [job, setJob] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ schedule: Schedule; action: 'start' | 'run' | 'delete' } | null>(null);
  const log = useQuery({ queryKey: ['schedule-history', kind, history], queryFn: () => request<Job[]>(`${base}/${history}/history`), enabled: !!history, refetchInterval: 2000 });
  const invalidate = [['named-schedules'], ['automation'], ['jobs'], ['accounts']];
  const save = useAction(async () => {
    if (!form?.account_ids.length) throw new Error('Select at least one bank account.');
    if (!form.start_date || !form.start_time) throw new Error('Choose a start date and run time.');
    const body = configuration(form);
    if (isBank) { body.enabled = false; body.paused = false; }
    body.name = body.name.trim() || `${accounts.data?.find((a) => a.id === body.account_ids[0])?.nickname ?? 'Bank'} schedule`;
    body.recipients = body.recipients.map((r) => r.trim()).filter(Boolean);
    body.cc = body.cc.map((r) => r.trim()).filter(Boolean);
    return request<Schedule>(editing ? `${base}/${editing}` : base, { method: editing ? 'PUT' : 'POST', body });
  }, { success: isBank ? 'Schedule saved — stopped. Click Start when you are ready.' : 'Report schedule saved', invalidate, onSuccess: () => setForm(null) });
  const update = useAction(({ s, enabled }: { s: Schedule; enabled: boolean }) => request(`${base}/${s.id}`, {
    method: 'PUT', body: { ...configuration(s), enabled, paused: false },
  }), { success: 'Schedule stopped', invalidate });
  const confirmed = useAction(async () => {
    if (!confirm) return;
    if (confirm.action === 'delete') return request(`${base}/${confirm.schedule.id}`, { method: 'DELETE' });
    if (confirm.action === 'run') return request(`${base}/${confirm.schedule.id}/run`, { method: 'POST' });
    await request(`${base}/${confirm.schedule.id}`, { method: 'PUT', body: { ...configuration(confirm.schedule), enabled: true, paused: false } });
    if (isBank && (!overview.data?.settings.master_enabled || overview.data.settings.paused)) await automationApi.master(true);
  }, { success: () => confirm?.action === 'delete' ? 'Schedule deleted' : confirm?.action === 'run' ? 'Request queued. Check history for the result.' : 'Schedule started. The next check follows your saved time.', invalidate,
    onSuccess: () => setConfirm(null) });
  const preview = useAction((id: string) => request<{ id: string }>(`${base}/${id}/preview`, { method: 'POST' }), { success: 'Preview generated', onSuccess: (r) => download(`/reports/${r.id}/download`) });
  const patch = (values: Partial<Configuration>) => setForm((f) => f ? { ...f, ...values } : f);
  const active = !!overview.data?.settings.master_enabled && !overview.data.settings.paused;
  const running = (s: Schedule) => s.enabled && !s.paused && (!isBank || active);
  return <Card padded={false}>
    <CardHeader className="px-5 pt-5 mb-3" icon={<CalendarClock className="h-4 w-4" />} title={isBank ? 'Your bank schedules' : 'Scheduled email reports'}
      subtitle={isBank ? 'Choose the start date, run time, repeat interval and time zone. Save, then click Start.' : 'Choose a report, recipients and delivery time.'}
      action={editable && <Button icon={<Plus className="h-4 w-4" />} onClick={() => {
        const draft = initial();
        const id = new URLSearchParams(window.location.search).get('account_id');
        const account = accounts.data?.find((a) => a.id === id && !a.is_demo);
        if (account) {
          draft.account_ids = [account.id];
          draft.country = account.country_code;
          draft.timezone = account.timezone || options.data?.countries.find((c) => c.code === account.country_code)?.timezones[0] || draft.timezone;
        }
        setEditing(null); setForm(draft);
      }}>{isBank ? 'Set automation time' : 'Create schedule'}</Button>} />
    {list.error && <div className="px-5 pb-3"><Notice tone="danger">{errorText(list.error)}</Notice></div>}
    <DataTable rows={list.data} loading={list.isLoading} rowKey={(s) => s.id} ariaLabel={isBank ? 'Bank schedules' : 'Report schedules'}
      toolbar={{ search: { placeholder: 'Search schedules' }, exportName: isBank ? 'bank-schedules' : 'report-schedules' }} pageSize={20}
      rowActions={(s) => [
        ...(editable ? [
          { label: 'Edit', icon: <Pencil />, onClick: () => { setEditing(s.id); setForm(configuration(s)); } },
          { label: isBank ? 'Check now' : 'Send now', icon: <PlayCircle />, hint: 'Queues a real request immediately', onClick: () => setConfirm({ schedule: s, action: 'run' }) },
          ...(!isBank ? [{ label: 'Preview report', icon: <FileSearch />, disabled: preview.isPending, onClick: () => preview.mutate(s.id) }] : []),
        ] : []),
        { label: 'History', icon: <History />, onClick: () => setHistory(s.id) },
        ...(editable ? [{ label: 'Delete', icon: <Trash2 />, destructive: true, separator: true, onClick: () => setConfirm({ schedule: s, action: 'delete' }) }] : []),
      ]}
      empty={<EmptyState icon={<CalendarClock className="h-6 w-6" />} title={isBank ? 'No bank schedules yet' : 'No report schedules yet'} body={isBank ? 'Create a schedule to run bank checks at a saved time. Saving never starts a bank login.' : 'Schedule a report to email it to recipients automatically.'} />}
      columns={[
      { key: 'name', header: 'Schedule', mobile: 'title', sortable: true, value: (s) => s.name, cell: (s) => <div><p className="font-medium text-ink">{s.name}</p><p className="text-xs text-muted">{frequencies.find(([value]) => value === s.frequency)?.[1] ?? s.frequency} at {s.start_time.slice(0, 5)} · {s.timezone}</p></div> },
      { key: 'dates', header: 'Run dates', type: 'date', sortable: true, value: (s) => s.start_date, cell: (s) => <div className="text-[13px]"><p>From {s.start_date}</p><p className="text-xs text-muted">{s.end_date ? `Until ${s.end_date}` : 'No end date'}</p></div> },
      { key: 'status', header: 'Status', type: 'status', mobile: 'meta', filterable: true, value: (s) => !s.enabled ? 'Saved — stopped' : s.paused ? 'Paused' : isBank && !active ? 'Stopped by main switch' : 'Scheduled', cell: (s) => !s.enabled ? <Badge tone="neutral" dot>Saved — stopped</Badge> : s.paused ? <Badge tone="warning" dot>Paused</Badge> : isBank && !active ? <Badge tone="warning" dot>Stopped by main switch</Badge> : <Badge tone="success" dot>Scheduled</Badge> },
      { key: 'next', header: 'Next check', type: 'date', value: (s) => running(s) ? s.next_run_at ?? '' : 'Starts only when you click Start', cell: (s) => running(s) ? local(s.next_run_at, s.timezone) : <span className="text-muted">Starts only when you click Start</span> },
      { key: 'control', header: <span className="sr-only">Start or stop</span>, label: 'Start / stop', align: 'right', hideable: false, mobile: 'meta', value: (s) => running(s) ? 'Running' : 'Stopped', cell: (s) => editable ? (running(s)
          ? <Button size="sm" variant="outline" icon={<Square className="h-3.5 w-3.5" />} disabled={update.isPending} onClick={() => update.mutate({ s, enabled: false })}>Stop</Button>
          : <Button size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={() => setConfirm({ schedule: s, action: 'start' })}>Start</Button>) : null },
    ]} />
    <Modal open={!!form} onClose={() => setForm(null)} title={isBank ? 'Set up a bank schedule' : 'Set up email reports'} size="xl">
      {form && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
        {isBank && <Notice>Saving keeps this schedule stopped. A bank check starts only after you choose Start or confirm Check now.</Notice>}
        <Field label="Schedule name"><Input placeholder="For example: Morning bank check" maxLength={120} value={form.name} onChange={(e) => patch({ name: e.target.value })} /></Field>
        <Field label="Schedule country" hint="Choose the country first. Only bank accounts in this country are offered. Time zones follow the selected country."><Select value={form.country} onChange={e=>{const c=options.data?.countries.find(c=>c.code===e.target.value);patch({country:e.target.value,timezone:c?.timezones[0] ?? 'UTC',account_ids:[]});}}>{options.data?.countries.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</Select></Field>
        <fieldset className="rounded-lg border border-line p-3 space-y-1"><legend className="px-1 text-[13px] font-medium">Bank accounts</legend>
          {accounts.isLoading && <p className="text-sm text-muted">Loading your accounts…</p>}
          {accounts.error && <Notice tone="danger">Accounts could not load. <Button type="button" size="sm" onClick={() => accounts.refetch()}>Try again</Button></Notice>}
          {accounts.data?.length === 0 && <p className="text-sm text-muted">Add your bank account from Accounts first.</p>}
          {accounts.data?.filter((a) => !a.is_demo && a.country_code === form.country).map((a) => <label key={a.id} className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-surface-2 cursor-pointer text-sm">
            <input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" checked={form.account_ids.includes(a.id)} onChange={(e) => {
              const ids = e.target.checked ? [...form.account_ids, a.id] : form.account_ids.filter((id) => id !== a.id);
              const country = options.data?.countries.find((c) => c.code === a.country_code);
              patch({ account_ids: ids, ...(e.target.checked && form.account_ids.length === 0 && country ? {
                country: country.code, timezone: a.timezone || country.timezones[0],
              } : {}) });
            }} /><span>{a.institution.name} ? {a.nickname} <span className="text-xs text-muted">{a.account_number_masked} ? {a.currency}</span></span></label>)}
        </fieldset>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Start date" hint="First day this schedule is allowed to run."><Input required type="date" value={form.start_date} onChange={(e) => patch({ start_date: e.target.value })} /></Field>
          <Field label="End date" hint="Optional. Leave empty to keep repeating."><Input type="date" min={form.start_date} value={form.end_date ?? ''} onChange={(e) => patch({ end_date: e.target.value || null })} /></Field>
          <Field label="How often?"><Select value={form.frequency} onChange={(e) => patch({ frequency: e.target.value })}>
            {frequencies.filter(([v]) => isBank || ['daily', 'weekly', 'monthly', 'custom'].includes(v)).map(([v, name]) => <option key={v} value={v}>{name}</option>)}</Select></Field>
          <Field label="Run time" hint="For example, 09:30 means 9:30 AM in the time zone below."><Input required type="time" value={form.start_time} onChange={(e) => patch({ start_time: e.target.value })} /></Field>
          <Field label="Time zone" hint="Run times use this country?s local time zone."><Select value={form.timezone} onChange={(e) => patch({ timezone: e.target.value })}>
            {Array.from(new Set([form.timezone, ...(options.data?.countries.find((c) => c.code === form.country)?.timezones ?? [])])).map((tz) => <option key={tz}>{tz}</option>)}</Select></Field>
          {form.frequency === 'weekly' && <fieldset><legend className="label">Days of the week</legend><div className="flex flex-wrap gap-3">
            {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((day, i) => <label key={day} className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" checked={form.weekdays.includes(i)} onChange={(e) => patch({ weekdays: e.target.checked ? [...form.weekdays, i] : form.weekdays.filter((d) => d !== i) })} /> {day}</label>)}
          </div></fieldset>}
          {form.frequency === 'monthly' && <Field label="Day of month"><Input type="number" min={1} max={31} value={form.month_day} onChange={(e) => patch({ month_day: +e.target.value })} /></Field>}
          {form.frequency === 'custom' && <Field label="Cron expression"><Input required value={form.cron} onChange={(e) => patch({ cron: e.target.value })} /></Field>}
        </div>
        {isBank && <Notice>Runs {frequencies.find(([value]) => value === form.frequency)?.[1].toLowerCase()} at {form.start_time.slice(0, 5)} ({form.timezone}), from {form.start_date}{form.end_date ? ` through ${form.end_date}` : ', with no end date'}. Save first, then click Start. Check now runs immediately.</Notice>}
        {!isBank && <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Report type"><Select value={form.report_type} onChange={(e) => patch({ report_type: e.target.value })}>{types.data?.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</Select></Field>
          <Field label="Attachment format"><Select value={form.file_format} onChange={(e) => patch({ file_format: e.target.value })}>{['pdf', 'csv', 'xlsx'].map((f) => <option key={f}>{f}</option>)}</Select></Field>
          <Field label="Recipients (comma separated)"><Input required value={form.recipients.join(',')} onChange={(e) => patch({ recipients: e.target.value.split(',') })} /></Field>
          <Field label="CC recipients"><Input value={form.cc.join(',')} onChange={(e) => patch({ cc: e.target.value.split(',') })} /></Field>
          <Toggle label="Enable scheduled delivery" checked={form.enabled} onChange={(v) => patch({ enabled: v })} />
        </div>}
        <details className="rounded-lg border border-line p-3"><summary className="cursor-pointer text-[13px] font-medium">More options (optional)</summary><div className="grid sm:grid-cols-2 gap-3 mt-4">

          <Field label="Maximum attempts"><Input type="number" min={1} max={10} value={form.max_attempts} onChange={(e) => patch({ max_attempts: +e.target.value })} /></Field>
          <Field label="Retry delay (seconds)"><Input type="number" min={5} max={3600} value={form.retry_delay_seconds} onChange={(e) => patch({ retry_delay_seconds: +e.target.value })} /></Field>
          <Field label="Execution timeout (seconds)"><Input type="number" min={60} max={7200} value={form.timeout_seconds} onChange={(e) => patch({ timeout_seconds: +e.target.value })} /></Field>
          <Field label="Execution window from"><Input type="time" value={form.window_start ?? ''} onChange={(e) => patch({ window_start: e.target.value || null })} /></Field>
          <Field label="Execution window to"><Input type="time" value={form.window_end ?? ''} onChange={(e) => patch({ window_end: e.target.value || null })} /></Field>
          {!isBank && <><Field label="Report period from"><Input type="date" value={form.date_from ?? ''} onChange={(e) => patch({ date_from: e.target.value || null })} /></Field>
            <Field label="Report period to"><Input type="date" value={form.date_to ?? ''} onChange={(e) => patch({ date_to: e.target.value || null })} /></Field></>}
        </div></details>
        <div className="flex justify-end gap-2 pt-1"><Button type="button" variant="outline" onClick={() => setForm(null)}>Cancel</Button><Button type="submit" loading={save.isPending} disabled={accounts.isLoading || accounts.isError}>Save schedule</Button></div>
      </form>}
    </Modal>
    <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} loading={confirmed.isPending} onConfirm={() => confirmed.mutate(undefined)}
      title={confirm?.action === 'delete' ? 'Delete this schedule?' : confirm?.action === 'run' ? (isBank ? 'Check the bank now?' : 'Send this report now?') : 'Start this schedule?'}
      confirmLabel={confirm?.action === 'delete' ? 'Delete schedule' : confirm?.action === 'run' ? (isBank ? 'Check now' : 'Send now') : 'Start schedule'}
      body={confirm?.action === 'delete' ? 'This removes the saved schedule. Your bank account and completed activity remain available.' : confirm?.action === 'run' ? 'This immediately queues a real request. Bank authentication may be required. Continue?'
        : `Checks follow the saved time in ${confirm?.schedule.timezone ?? ''}. ${isBank && !active ? 'Automatic checks will be switched on; other schedules you previously started can also run.' : ''} Saving alone never starts a check.`} />
    <Modal open={!!history} onClose={() => setHistory(null)} title="Schedule history" size="xl">
      <DataTable rows={log.data} loading={log.isLoading} error={log.error} rowKey={(j) => j.id} ariaLabel="Schedule history" toolbar={{ exportName: 'schedule-history' }} pageSize={20}
        rowActions={(j) => [{ label: 'View', icon: <History />, hint: 'Job logs and screenshots', onClick: () => setJob(j.id) }]} columns={[
        { key: 'time', header: 'Time', type: 'date', mobile: 'title', sortable: true, value: (j) => j.created_at, cell: (j) => new Date(j.created_at).toLocaleString('en-GB') },
        { key: 'status', header: 'Status', type: 'status', mobile: 'meta', filterable: true, value: (j) => j.status, cell: (j) => <StatusBadge status={j.status} /> },
        { key: 'result', header: 'Result', fill: true, cell: (j) => <span className="text-[13px] text-muted">{j.error_message ?? j.progress_message ?? 'Waiting'}</span> },
      ]} />
    </Modal>
    <JobDetailModal jobId={job} onClose={() => setJob(null)} />
  </Card>;
}
