/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import { Eye, Mail, Send, ServerCog } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, CardHeader, Field, Input, Select, Toggle } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { request } from '@/services/http';
import type { Job } from '@/types/api';
import { JobDetailModal } from '@/features/automation/JobDetailModal';

interface SMTP { host: string; port: number; security: string; username: string; sender: string; from_name: string;
  reply_to: string | null; default_recipient: string | null; enabled: boolean; configured?: boolean; password_saved?: boolean }
const LABELS = { host: 'SMTP host', username: 'SMTP username', sender: 'From email', from_name: 'From name', reply_to: 'Reply-To email', default_recipient: 'Default recipient (optional)' } as const;
export function SMTPSettings() {
  const path = '/settings/email/smtp';
  const q = useQuery({ queryKey: ['smtp'], queryFn: () => request<SMTP>(path) });
  const history = useQuery({ queryKey: ['email-history'], queryFn: () => request<Job[]>('/settings/email/history'), refetchInterval: 5000 });
  const [f, setF] = useState<SMTP>({ host: '', port: 587, security: 'starttls', username: '', sender: '', from_name: 'Meridian', reply_to: null, default_recipient: null, enabled: true });
  const [password, setPassword] = useState('');
  const [recipient, setRecipient] = useState('');
  const [job, setJob] = useState<string | null>(null);
  useEffect(() => { if (q.data?.configured) { const { configured: _c, password_saved: _p, ...values } = q.data; void _c; void _p; setF(values); } }, [q.data]);
  const save = useAction(() => request(path, { method: 'PUT', body: { ...f, ...(password ? { password } : {}) } }),
    { success: 'SMTP settings saved', invalidate: [['smtp']], onSuccess: () => setPassword('') });
  const test = useAction(() => request(`${path}/test`, { method: 'POST' }), { success: 'SMTP connection and authentication verified' });
  const send = useAction(() => request(`${path}/send-test`, { method: 'POST', body: { recipient } }),
    { success: 'Test email queued — check delivery history', invalidate: [['email-history']] });
  const field = (key: keyof typeof LABELS) => <Field key={key} label={LABELS[key]}>
    <Input required={key === 'host' || key === 'sender'} type={['sender', 'reply_to', 'default_recipient'].includes(key) ? 'email' : 'text'} value={f[key] ?? ''} onChange={(e) => setF({ ...f, [key]: e.target.value || (['reply_to', 'default_recipient'].includes(key) ? null : '') })} /></Field>;
  return <div className="space-y-4"><Card>
    <CardHeader icon={<ServerCog className="h-4 w-4" />} title="SMTP & email settings" subtitle="Organisation sender for reports, invitations and balance alerts"
      action={q.data && <Badge tone={q.data.configured ? 'success' : 'neutral'} dot>{q.data.configured ? 'Configured' : 'Not configured'}</Badge>} />
    <Notice>Get the SMTP host, port, encryption method and username from your email provider. Generate an app password if required. Save settings before testing. SMTP acceptance confirms submission; check the recipient inbox for final delivery.</Notice>
    {q.error && <Notice tone="danger" className="mt-3">{errorText(q.error)}</Notice>}
    <form className="mt-5 space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
      <section><p className="eyebrow mb-3">Server</p><div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {field('host')}
        <Field label="SMTP port"><Input required type="number" min={1} max={65535} value={f.port} onChange={(e) => setF({ ...f, port: +e.target.value })} /></Field>
        <Field label="Encryption"><Select value={f.security} onChange={(e) => setF({ ...f, security: e.target.value })}><option value="starttls">STARTTLS</option><option value="ssl">SSL</option><option value="none">None</option></Select></Field>
        {field('username')}
        <Field label="SMTP password / app password" hint={q.data?.password_saved ? 'Saved. Leave blank to keep for the same SMTP identity.' : 'No password saved'}><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      </div></section>
      <section><p className="eyebrow mb-3">Sender identity</p><div className="grid sm:grid-cols-2 gap-4">
        {field('sender')}{field('from_name')}{field('reply_to')}{field('default_recipient')}
      </div></section>
      <div className="flex items-center justify-between gap-4 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3">
        <div><p className="text-sm font-medium text-ink">Enable email notifications</p><p className="text-[12.5px] text-muted">Reports, invitations and alerts are sent through this sender.</p></div>
        <Toggle label="Enable email notifications" checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
      </div>
      <div className="-mx-5 -mb-5 flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t border-line bg-surface-2/60 px-5 py-3">
        <Button type="button" variant="outline" loading={test.isPending} onClick={() => test.mutate(undefined)}>Test SMTP connection</Button>
        <Button type="submit" loading={save.isPending}>Save settings</Button>
      </div>
    </form>
  </Card>
  <Card><CardHeader icon={<Send className="h-4 w-4" />} title="Send a test email" subtitle="Uses the saved settings. Delivery appears in the history below." />
    <form className="flex flex-col sm:flex-row gap-2 sm:max-w-xl" onSubmit={(e) => { e.preventDefault(); send.mutate(undefined); }}>
      <Input aria-label="Test email recipient" required type="email" placeholder="Test recipient" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
      <Button type="submit" variant="secondary" className="shrink-0" loading={send.isPending} icon={<Mail className="h-4 w-4" />}>Send test email</Button></form>
  </Card>
  <Card padded={false}><div className="p-5 pb-0"><CardHeader title="Email delivery history" subtitle="Inspect a job to review or retry delivery" /></div>
    <DataTable rows={history.data} loading={history.isLoading} error={history.error} onRetry={() => history.refetch()} rowKey={(j) => j.id} pageSize={20} ariaLabel="Email delivery history"
      toolbar={{ search: true, exportName: 'email-delivery-history' }}
      rowActions={(j) => [{ label: 'View / retry', icon: <Eye />, onClick: () => setJob(j.id) }]}
      columns={[
      { key: 'type', header: 'Type', label: 'Type', type: 'text', sortable: true, filterable: true, mobile: 'title', value: (j) => j.job_type.replaceAll('_', ' '), cell: (j) => <span className="capitalize">{j.job_type.replaceAll('_', ' ')}</span> },
      { key: 'time', header: 'Created', label: 'Created', type: 'date', sortable: true, value: (j) => j.created_at, cell: (j) => <span className="text-muted num">{new Date(j.created_at).toLocaleString('en-GB')}</span> },
      { key: 'status', header: 'Delivery', label: 'Delivery', type: 'status', sortable: true, filterable: true, mobile: 'meta', value: (j) => j.result.email_sent ? 'Accepted by SMTP' : j.result.skipped ? 'Skipped' : j.status.replaceAll('_', ' '), cell: (j) => j.result.email_sent ? <Badge tone="success" dot>Accepted by SMTP</Badge> : j.result.skipped ? <Badge tone="neutral">Skipped</Badge> : <Badge tone={j.status === 'failed' ? 'danger' : 'neutral'} dot>{j.status.replaceAll('_', ' ')}</Badge> },
      { key: 'error', header: 'Details', label: 'Details', type: 'text', fill: true, value: (j) => j.error_message ?? String(j.result.skipped ?? ''), cell: (j) => <span className="text-muted text-[13px]">{j.error_message ?? String(j.result.skipped ?? '')}</span> },
    ]} /></Card><JobDetailModal jobId={job} onClose={() => setJob(null)} /></div>;
}
