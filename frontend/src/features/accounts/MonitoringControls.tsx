import { Modal } from '@/components/ui/Modal';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Card, CardHeader, Field, Input, Select } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { useAction } from '@/hooks/useMutationToast';
import { request } from '@/services/http';
import type { Account } from '@/types/api';
import { AccountMailSettings } from './AccountMailSettings';
import { dateTime } from '@/utils/format';
import { AdvancedAlerts } from './AdvancedAlerts';

interface Monitoring {
  verification_wait_seconds: number;
  email_enabled: boolean;
  recipients: string[];
  capture_statement_screenshot: boolean;
  email_configured: boolean;
  bank_login_method?: 'password' | 'qr';
  latest_email?: { status: string; sent: boolean; finished_at: string | null; error: string | null; skipped?: string | null } | null;
}

export function MonitoringControls({ account, editable }: { account: Account; editable: boolean }) {
  const path = `/accounts/${account.id}/monitoring`;
  const [emailPreview, setEmailPreview] = useState<string | null>(null);
  const preview = useAction(async () => {
    const response = await request<Response>(`/accounts/${account.id}/balance-email-preview`, { raw: true });
    setEmailPreview(await response.text());
  });
  const q = useQuery({ queryKey: ['monitoring', account.id], queryFn: () => request<Monitoring>(path), refetchInterval: 10000 });
  const [target, setTarget] = useState(account.low_balance_threshold ?? '');
  const [wait, setWait] = useState('600');
  const [enabled, setEnabled] = useState(false);
  const [recipients, setRecipients] = useState('');
  const [loginMethod, setLoginMethod] = useState<'password' | 'qr'>('password');
  useEffect(() => { setTarget(account.low_balance_threshold ?? ''); }, [account.low_balance_threshold]);
  useEffect(() => {
    if (!q.data) return;
    setWait(String(q.data.verification_wait_seconds));
    setEnabled(q.data.email_enabled);
    setRecipients(q.data.recipients.join(', '));
    setLoginMethod(q.data.bank_login_method ?? 'password');
  }, [q.data]);
  const send=useAction(()=>request<{created:boolean;job_id:string}>(`/accounts/${account.id}/send-balance-report`,{method:'POST'}),{success:r=>r.created?'Real balance email queued. Delivery status updates below.':'A balance report is already queued or was requested recently; check its delivery status below.',invalidate:[['monitoring',account.id],['mail-activity'],['jobs']]});
  const save = useAction(async () => {
    const settings = { ...q.data };
    delete settings.email_configured;
    delete settings.latest_email;
    await request(path, { method: 'PUT', body: {
      ...settings,
      verification_wait_seconds: Number(wait), email_enabled: target.trim() ? !!recipients.trim() : enabled,
      recipients: recipients.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean),
      capture_statement_screenshot: true,
      low_balance_threshold: target.trim() || null,
      bank_login_method: loginMethod,
    } });
  }, { success: 'Monitoring settings saved', invalidate: [['monitoring', account.id], ['account', account.id], ['accounts']] });
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(undefined); };
  return <><Card className="mb-4">
    <CardHeader title="Balance target & alerts" subtitle="After a verified balance or validated statement is processed, compare it with your target." />
    {q.isLoading && <p role="status" className="text-sm text-muted">Loading balance target settings…</p>}
    {q.isError && <Notice tone="warning">Monitoring settings could not load. <Button variant="outline" size="sm" onClick={() => q.refetch()}>Retry loading settings</Button></Notice>}
    {q.data && <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded-full border border-line px-3 py-1">Target: {account.low_balance_threshold ? 'Set' : 'Not set'}</span>
        <span className="rounded-full border border-line px-3 py-1">Email alerts: {account.low_balance_threshold != null ? 'Automatic (target set)' : q.data.email_enabled ? 'On' : 'Off'}</span>
        <span className="rounded-full border border-line px-3 py-1">Sender: {q.data.email_configured ? 'Saved' : 'Setup needed'}</span>
      </div>
      {q.data.latest_email && <Notice tone={q.data.latest_email.sent ? 'info' : q.data.latest_email.status === 'failed' ? 'warning' : 'info'}
        title={q.data.latest_email.sent ? 'Latest email sent' : q.data.latest_email.skipped ? 'Latest email skipped' : q.data.latest_email.status === 'failed' ? 'Email needs attention' : 'Email delivery in progress'}>
        {q.data.latest_email.sent ? `Accepted by your mail server${q.data.latest_email.finished_at ? ` · ${dateTime(q.data.latest_email.finished_at)}` : ''}. Check Inbox or Spam.`
          : q.data.latest_email.skipped || q.data.latest_email.error || 'The email job will update here automatically.'}
      </Notice>}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Field label={`Minimum balance target (${account.currency})`} htmlFor="monitor-target" hint="A target automatically enables a warning for every verified automation run below it.">
          <Input id="monitor-target" type="number" min="0" step="0.01" required={enabled} value={target} disabled={!editable} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Field label="OTP / verification wait (seconds)" htmlFor="monitor-wait" hint="60–720 seconds; applies to the next bank run.">
          <Input id="monitor-wait" type="number" min="60" max="720" required value={wait} disabled={!editable} onChange={(e) => setWait(e.target.value)} />
        </Field>
        <Field label="Alert email recipients" htmlFor="monitor-recipients" hint="Optional. Blank uses your organisation default or the email of the user who sets this target.">
          <Input id="monitor-recipients" value={recipients} required={enabled && !target.trim()} disabled={!editable} onChange={(e) => setRecipients(e.target.value)} placeholder="name@example.com" />
        </Field>
      </div>
      <Field label="Preferred bank login for Run now / Authenticate" htmlFor="monitor-login" hint="QR opens the bank's login QR; scan and approve with the official banking app.">
        <Select id="monitor-login" value={loginMethod} disabled={!editable} onChange={(e) => setLoginMethod(e.target.value as 'password' | 'qr')}>
          <option value="password">Saved ID / password</option><option value="qr">QR / bank app login</option>
        </Select>
      </Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!target.trim() || enabled} disabled={!editable || !!target.trim()} onChange={(e) => setEnabled(e.target.checked)} />Email every completed automation run when the verified balance is below target</label>
      {!!target.trim() && <p className="text-sm text-muted">Automatic because a minimum target is set. Each new run sends its own warning, even when the balance stays the same.</p>}
<p className="text-sm text-muted">Bank checks always save and verify the account screenshot. The browser stays open while statement processing and enabled email delivery finish.</p>
      {!q.data.email_configured && <Notice tone="warning">Set up the sender email for this account below to deliver emails. In-app alerts still work.</Notice>}
      <p className="text-sm text-muted">Statement closing balances show the statement date. They are not live bank balances. Uncertain extraction goes to review before email alerts. Statement downloads always attempt to save the verified bank screen. Bank balance screenshots are required. Login and OTP screens are never captured.</p>
      {editable && <Button type="submit" loading={save.isPending}>Save monitoring settings</Button>}
    </form>}
    <Modal open={emailPreview !== null} onClose={() => setEmailPreview(null)} title="Balance email preview" size="xl">
      {emailPreview && <iframe title="Balance alert email preview" sandbox="" srcDoc={emailPreview} className="w-full h-[75vh] border-0 rounded-xl bg-white" />}
    </Modal>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button variant="outline" loading={preview.isPending} onClick={() => preview.mutate(undefined)}>Preview balance email</Button>
      {editable&&<Button variant="outline" disabled={!q.data?.email_configured||!q.data?.email_enabled} loading={send.isPending} onClick={()=>send.mutate(undefined)}>Send latest verified balance</Button>}
      <Link className="link text-sm" to="/audit-logs#mail-activity">SMTP setup status &amp; delivery history</Link>
    </div>
    {editable && <AccountMailSettings key={account.id} accountId={account.id} />}
  </Card><AdvancedAlerts accountId={account.id} editable={editable} /></>;
}
