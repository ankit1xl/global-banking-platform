import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, Card, CardHeader, Field, Input, Toggle } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { request } from '@/services/http';

interface Rules { advanced_alerts: boolean; maximum_balance: string | null; target_balance: string | null;
  alert_below_target: boolean; alert_above_target: boolean; alert_on_change: boolean; alert_on_stale: boolean;
  stale_after_hours: number; cooldown_minutes: number; recovery_notifications: boolean;
  email_enabled: boolean; recipients: string[]; verification_wait_seconds: number; capture_statement_screenshot: boolean; bank_login_method: string }
interface Event { id: string; type: string; threshold: string | null; amount: string | null; created_at: string; resolved_at: string | null; recipients: string[]; delivery_status: string }
export function AdvancedAlerts({ accountId, editable }: { accountId: string; editable: boolean }) {
  const path = `/accounts/${accountId}`;
  const q = useQuery({ queryKey: ['monitoring', accountId], queryFn: () => request<Rules>(`${path}/monitoring`) });
  const history = useQuery({ queryKey: ['balance-alert-history', accountId], queryFn: () => request<Event[]>(`${path}/balance-alert-history`), enabled: !!q.data?.advanced_alerts, refetchInterval: 10000 });
  const [f, setF] = useState<Rules | null>(null);
  useEffect(() => { if (q.data) { const { email_configured: _e, latest_email: _l, ...rules } = q.data as Rules & { email_configured?: boolean; latest_email?: unknown }; void _e; void _l; setF(rules); } }, [q.data]);
  const save = useAction(() => request(`${path}/monitoring`, { method: 'PUT', body: f }), { success: 'Balance alert rules saved', invalidate: [['monitoring', accountId], ['balance-alert-history', accountId]] });
  return <Card className="mt-4"><CardHeader title="Automatic balance alert rules" subtitle="Extra alert rules use fresh verified balances. Each automation run below the minimum target sends its own warning email." />
    {q.error && <Notice tone="danger">{errorText(q.error)}</Notice>}
    {f && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
      <Toggle disabled={!editable} label="Use stateful balance alerts" checked={f.advanced_alerts} onChange={(v) => setF({ ...f, advanced_alerts: v })} />
      <div className="grid sm:grid-cols-2 gap-3">
        {(['target_balance', 'maximum_balance', 'stale_after_hours', 'cooldown_minutes'] as const).map((key) => <Field key={key} label={({ target_balance: 'Target balance (minimum uses the account target above)', maximum_balance: 'Maximum balance (optional)', stale_after_hours: 'Balance freshness / stale period (hours)', cooldown_minutes: 'Change notification cooldown (minutes)' })[key]}><Input disabled={!editable} type="number" min={key.endsWith('balance') ? 0 : 1} step={key.endsWith('balance') ? '0.01' : '1'} value={f[key] ?? ''} onChange={(e) => setF({ ...f, [key]: key.endsWith('balance') ? e.target.value || null : +e.target.value })} /></Field>)}
        {(['alert_below_target', 'alert_above_target', 'alert_on_change', 'alert_on_stale', 'recovery_notifications'] as const).map((key) => <Toggle key={key} disabled={!editable} label={({ alert_below_target: 'Below target', alert_above_target: 'Above maximum / target', alert_on_change: 'Balance changes', alert_on_stale: 'Balance not updated', recovery_notifications: 'Recovery notifications' })[key]} checked={f[key]} onChange={(v) => setF({ ...f, [key]: v })} />)}
      </div>
      <p className="text-sm text-muted">Uses the email enablement and recipients configured above. Stale notifications report missing updates without presenting a stale balance as current.</p>
      {editable && <Button type="submit" loading={save.isPending}>Save alert rules</Button>}
    </form>}
    <div className="mt-4"><DataTable rows={history.data} loading={history.isLoading} error={history.error} rowKey={(r) => r.id} columns={[
      { key: 'type', header: 'Alert', cell: (r) => r.type.replaceAll('_', ' ') },
      { key: 'threshold', header: 'Threshold', cell: (r) => r.threshold ?? 'Not applicable' },
      { key: 'amount', header: 'Verified balance', cell: (r) => r.amount ?? 'Not available' },
      { key: 'time', header: 'Recorded', cell: (r) => new Date(r.created_at).toLocaleString('en-GB') },
      { key: 'recipient', header: 'Recipients', cell: (r) => r.recipients.join(', ') },
      { key: 'email', header: 'Delivery', cell: (r) => r.delivery_status },
      { key: 'state', header: 'State', cell: (r) => r.resolved_at ? 'Resolved' : 'Unresolved' },
    ]} /></div>
  </Card>;
}
