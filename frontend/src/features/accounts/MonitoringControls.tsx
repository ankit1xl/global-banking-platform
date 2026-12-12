import { Modal } from '@/components/ui/Modal';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Badge, Button, Card, CardHeader, Field, Input, Select } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { useAction } from '@/hooks/useMutationToast';
import { request } from '@/services/http';
import type { Account } from '@/types/api';
import { AccountMailSettings } from './AccountMailSettings';
import { dateTime } from '@/utils/format';
import { AdvancedAlerts } from './AdvancedAlerts';
import { Money } from '@/components/Money';

interface Monitoring {
  verification_wait_seconds: number;
  email_enabled: boolean;
  custom_rules?: unknown[];
  repeat_notifications?: boolean;
  recipients: string[];
  capture_statement_screenshot: boolean;
  email_configured: boolean;
  bank_login_method?: 'password' | 'qr';
  latest_email?: { status: string; sent: boolean; finished_at: string | null; error: string | null; skipped?: string | null } | null;
}

export function MonitoringControls({ account, editable }: { account: Account; editable: boolean }) {
  const recorded = Object.values(account.balances ?? {}).filter((b) => b && b.currency === account.currency && ['provider_reported','statement_derived','bank_page_observed'].includes(b.verification_status ?? ''))
    .sort((a,b) => new Date(b!.as_of).getTime()-new Date(a!.as_of).getTime())[0];
  const path = `/accounts/${account.id}/monitoring`;
  const [repeat, setRepeat] = useState(false);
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
    setRepeat(q.data.repeat_notifications ?? false);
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
      verification_wait_seconds: Number(wait), email_enabled: enabled, repeat_notifications: repeat, use_default_recipient: enabled && !recipients.trim(),
      recipients: recipients.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean),
      capture_statement_screenshot: true,
      low_balance_threshold: target.trim() || null,
      bank_login_method: loginMethod,
    } });
  }, { success: 'Monitoring settings saved', invalidate: [['monitoring', account.id], ['account', account.id], ['accounts']] });
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(undefined); };
  return <><Card className="mb-4">
    <CardHeader title="Balance target & alerts" subtitle="After a verified balance or validated statement is processed, compare it with your target." />
    <div className="rounded-lg border border-line bg-surface-2/50 p-4 mb-4 text-sm"><p className="text-[12.5px] font-medium text-muted">Latest recorded eligible balance</p>{recorded ? <><Money value={recorded.amount} currency={recorded.currency} className="block mt-1 text-xl font-semibold text-ink num" /><p className="mt-1 text-xs text-muted">{recorded.balance_type.replaceAll('_',' ')} · {dateTime(recorded.as_of)} · {recorded.source}</p><p className="text-xs text-muted mt-1">{recorded.balance_type.startsWith('statement_') ? 'Historical statement value, not a live bank balance.' : 'Check the source timestamp before treating this as current.'}</p></> : <p className="text-muted">No verified balance available. Complete an authorised bank check or validate a statement.</p>}</div>
    {q.isLoading && <p role="status" className="text-sm text-muted">Loading balance target settings…</p>}
    {q.isError && <Notice tone="warning">Monitoring settings could not load. <Button variant="outline" size="sm" onClick={() => q.refetch()}>Retry loading settings</Button></Notice>}
    {q.data && <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Badge tone={account.low_balance_threshold ? 'success' : 'neutral'} dot>Target: {account.low_balance_threshold ? 'Set' : 'Not set'}</Badge>
        <Badge tone={q.data.email_enabled ? 'success' : 'neutral'} dot>Email alerts: {q.data.email_enabled ? 'On' : 'Off'}</Badge>
        <Badge tone={q.data.email_configured ? 'success' : 'warning'} dot>Sender: {q.data.email_configured ? 'Saved' : 'Setup needed'}</Badge>
      </div>
      {q.data.latest_email && <Notice tone={q.data.latest_email.sent ? 'info' : q.data.latest_email.status === 'failed' ? 'warning' : 'info'}
        title={q.data.latest_email.sent ? 'Latest email sent' : q.data.latest_email.skipped ? 'Latest email skipped' : q.data.latest_email.status === 'failed' ? 'Email needs attention' : 'Email delivery in progress'}>
        {q.data.latest_email.sent ? `Accepted by your mail server${q.data.latest_email.finished_at ? ` · ${dateTime(q.data.latest_email.finished_at)}` : ''}. Check Inbox or Spam.`
          : q.data.latest_email.skipped || q.data.latest_email.error || 'The email job will update here automatically.'}
      </Notice>}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Field label={`Minimum balance target (${account.currency})`} htmlFor="monitor-target" hint="Alerts use verified evidence. Unchanged breaches repeat only when you explicitly enable repeat notifications.">
          <Input id="monitor-target" type="number" min="0" step="0.01" required={enabled && !q.data.custom_rules?.length} value={target} disabled={!editable} onChange={(e) => setTarget(e.target.value)} />
        </Field>

        <Field label="Alert email recipients" htmlFor="monitor-recipients" hint="Optional. Blank uses your organisation default or the email of the user who sets this target.">
          <Input id="monitor-recipients" value={recipients} required={enabled && !target.trim()} disabled={!editable} onChange={(e) => setRecipients(e.target.value)} placeholder="name@example.com" />
        </Field>
      </div>
      <details className="rounded-lg border border-line p-4"><summary className="cursor-pointer text-[13px] font-medium text-ink hover:text-brand-700">Bank login and verification (optional)</summary><div className="grid sm:grid-cols-2 gap-4 mt-4">        <Field label="OTP / verification wait (seconds)" htmlFor="monitor-wait" hint="60–720 seconds; applies to the next bank run.">
          <Input id="monitor-wait" type="number" min="60" max="720" required value={wait} disabled={!editable} onChange={(e) => setWait(e.target.value)} />
        </Field>      <Field label="Preferred bank login for Run now / Authenticate" htmlFor="monitor-login" hint="QR opens the bank's login QR; scan and approve with the official banking app.">
        <Select id="monitor-login" value={loginMethod} disabled={!editable} onChange={(e) => setLoginMethod(e.target.value as 'password' | 'qr')}>
          <option value="password">Saved ID / password</option><option value="qr">QR / bank app login</option>
        </Select>
      </Field></div></details>
      <div className="space-y-2">
      <label className="flex items-center gap-2.5 text-sm"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" checked={enabled} disabled={!editable} onChange={(e) => setEnabled(e.target.checked)} />Enable balance alert emails</label>
      <label className="flex items-center gap-2.5 text-sm"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" checked={repeat} disabled={!editable} onChange={(e) => setRepeat(e.target.checked)} />Repeat warnings after every completed run while below target</label>
      </div>
<p className="text-[12.5px] text-muted">Verified screenshots from the same bank run are included in the email when available. Bank, account name/type, country and local date/time are filled automatically.</p>
      {!q.data.email_configured && <Notice tone="warning">Set up the sender email for this account below to deliver emails. In-app alerts still work.</Notice>}
      <p className="text-[12.5px] text-muted">Statement closing balances show the statement date. They are not live bank balances. Uncertain extraction goes to review before email alerts. Statement downloads always attempt to save the verified bank screen. Bank balance screenshots are required. Login and OTP screens are never captured.</p>
      {editable && <Button type="submit" loading={save.isPending}>Save monitoring settings</Button>}
    </form>}
    <Modal open={emailPreview !== null} onClose={() => setEmailPreview(null)} title="Balance email preview" size="xl">
      {emailPreview && <iframe title="Balance alert email preview" sandbox="" srcDoc={emailPreview} className="w-full h-[75vh] border-0 rounded-xl bg-white" />}
    </Modal>
    <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">
      <Button variant="outline" loading={preview.isPending} onClick={() => preview.mutate(undefined)}>Preview balance email</Button>
      {editable&&<Button variant="outline" disabled={!q.data?.email_configured||!q.data?.email_enabled} loading={send.isPending} onClick={()=>send.mutate(undefined)}>Send latest verified balance</Button>}
      <Link className="link text-sm" to="/audit-logs#mail-activity">SMTP setup status &amp; delivery history</Link>
    </div>
    {editable && <details className="mt-4 rounded-lg border border-line p-4"><summary className="cursor-pointer text-[13px] font-medium text-ink hover:text-brand-700">Sender email setup (optional override)</summary><AccountMailSettings key={account.id} accountId={account.id} /></details>}
  </Card><AdvancedAlerts accountId={account.id} editable={editable} /></>;
}
