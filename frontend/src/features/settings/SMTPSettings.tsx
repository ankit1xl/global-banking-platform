import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, Card, CardHeader, Field, Input, Select, Toggle } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { request } from '@/services/http';
import type { Job } from '@/types/api';
import { JobDetailModal } from '@/features/automation/JobDetailModal';

interface SMTP { host: string; port: number; security: string; username: string; sender: string; from_name: string;
  reply_to: string | null; default_recipient: string | null; enabled: boolean; configured?: boolean; password_saved?: boolean }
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
  return <div className="space-y-4"><Card>
    <CardHeader title="SMTP & email settings" subtitle="Organisation sender for reports, invitations and balance alerts" />
    <Notice>Get the SMTP host, port, encryption method and username from your email provider. Generate an app password if required. Save settings before testing. SMTP acceptance confirms submission; check the recipient inbox for final delivery.</Notice>
    {q.error && <Notice tone="danger">{errorText(q.error)}</Notice>}
    <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
      <div className="grid sm:grid-cols-2 gap-4">
        {(['host', 'username', 'sender', 'from_name', 'reply_to', 'default_recipient'] as const).map((key) => <Field key={key} label={({ host: 'SMTP host', username: 'SMTP username', sender: 'From email', from_name: 'From name', reply_to: 'Reply-To email', default_recipient: 'Default recipient (optional)' })[key]}>
          <Input required={key === 'host' || key === 'sender'} type={['sender', 'reply_to', 'default_recipient'].includes(key) ? 'email' : 'text'} value={f[key] ?? ''} onChange={(e) => setF({ ...f, [key]: e.target.value || (['reply_to', 'default_recipient'].includes(key) ? null : '') })} /></Field>)}
        <Field label="SMTP port"><Input required type="number" min={1} max={65535} value={f.port} onChange={(e) => setF({ ...f, port: +e.target.value })} /></Field>
        <Field label="Encryption"><Select value={f.security} onChange={(e) => setF({ ...f, security: e.target.value })}><option value="starttls">STARTTLS</option><option value="ssl">SSL</option><option value="none">None</option></Select></Field>
        <Field label="SMTP password / app password" hint={q.data?.password_saved ? 'Saved. Leave blank to keep for the same SMTP identity.' : 'No password saved'}><Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      </div>
      <Toggle label="Enable email notifications" checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
      <div className="flex gap-2"><Button type="submit" loading={save.isPending}>Save settings</Button><Button type="button" variant="outline" loading={test.isPending} onClick={() => test.mutate(undefined)}>Test SMTP connection</Button></div>
    </form>
    <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); send.mutate(undefined); }}><Input aria-label="Test email recipient" required type="email" placeholder="Test recipient" value={recipient} onChange={(e) => setRecipient(e.target.value)} /><Button type="submit" loading={send.isPending}>Send test email</Button></form>
  </Card><Card><CardHeader title="Email delivery history" subtitle="Inspect a job to review or retry delivery" />
    <DataTable rows={history.data} loading={history.isLoading} error={history.error} rowKey={(j) => j.id} columns={[
      { key: 'type', header: 'Type', cell: (j) => j.job_type.replaceAll('_', ' ') },
      { key: 'time', header: 'Created', cell: (j) => new Date(j.created_at).toLocaleString('en-GB') },
      { key: 'status', header: 'Delivery', cell: (j) => j.result.email_sent ? 'Accepted by SMTP' : j.result.skipped ? 'Skipped' : j.status },
      { key: 'error', header: 'Details', cell: (j) => j.error_message ?? String(j.result.skipped ?? '') },
      { key: 'actions', header: 'Actions', cell: (j) => <Button size="sm" onClick={() => setJob(j.id)}>View / retry</Button> },
    ]} /></Card><JobDetailModal jobId={job} onClose={() => setJob(null)} /></div>;
}
