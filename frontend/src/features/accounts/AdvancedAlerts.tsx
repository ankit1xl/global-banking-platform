/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, CardHeader, Field, Input, Select, Toggle } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { request } from '@/services/http';

type CustomRule={id:string;name:string;severity:string;condition:string;threshold:string;enabled:boolean};
interface Rules { custom_rules?: CustomRule[]; advanced_alerts: boolean; maximum_balance: string | null; target_balance: string | null;
  alert_below_target: boolean; alert_above_target: boolean; alert_on_change: boolean; alert_on_stale: boolean;
  stale_after_hours: number; cooldown_minutes: number; recovery_notifications: boolean;
  email_enabled: boolean; recipients: string[]; verification_wait_seconds: number; capture_statement_screenshot: boolean; bank_login_method: string }
interface Event { id: string; type: string; threshold: string | null; amount: string | null; created_at: string; resolved_at: string | null; recipients: string[]; delivery_status: string }
export function AdvancedAlerts({ accountId, editable }: { accountId: string; editable: boolean }) {
  const path = `/accounts/${accountId}`;
  const q = useQuery({ queryKey: ['monitoring', accountId], queryFn: () => request<Rules>(`${path}/monitoring`) });
  const history = useQuery({ queryKey: ['balance-alert-history', accountId], queryFn: () => request<Event[]>(`${path}/balance-alert-history`), enabled: !!q.data?.advanced_alerts || !!q.data?.email_enabled, refetchInterval: 10000 });
  const [f, setF] = useState<Rules | null>(null);
  const [dirty,setDirty]=useState(false);
  const updateForm=(value:Rules)=>{setDirty(true);setF(value);};
  useEffect(() => { if (q.data && !dirty) { const { email_configured: _e, latest_email: _l, ...rules } = q.data as Rules & { email_configured?: boolean; latest_email?: unknown }; void _e; void _l; setF(rules); } }, [q.data,dirty]);
  const save = useAction(() => request(`${path}/monitoring`, { method: 'PUT', body: f }), { success: 'Balance alert rules saved', onSuccess:()=>setDirty(false), invalidate: [['monitoring', accountId], ['balance-alert-history', accountId]] });
  return <Card className="mt-4"><CardHeader title="Custom alerts for this account" subtitle="Extra alert rules use fresh verified balances. Unchanged threshold breaches are suppressed unless repeat warnings are enabled above." />
    {q.error && <Notice tone="danger">{errorText(q.error)}</Notice>}
    {f && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
      <div className="space-y-3"><Notice>Name each alert, choose its importance and amount. Example: Low balance below 50,000; Emergency minimum below 10,000. Email settings above apply to this account only.</Notice>{(f.custom_rules ?? []).map((rule)=><div key={rule.id} className="rounded-lg border border-line bg-surface-2/60 p-4 space-y-3"><div className="flex justify-between items-center gap-3"><strong className="text-[14px] text-ink">{rule.name || 'New alert'}</strong><Button type="button" variant="ghost" size="sm" disabled={!editable} onClick={()=>updateForm({...f,custom_rules:f.custom_rules?.filter(r=>r.id!==rule.id)})}>Remove</Button></div><div className="grid sm:grid-cols-2 gap-3">{(['name','threshold'] as const).map(key=><Field key={key} label={key==='name'?'Alert name':'Amount in account currency'}><Input required disabled={!editable} type={key==='threshold'?'number':'text'} min={0} step="0.01" minLength={key==='name'?2:undefined} maxLength={key==='name'?80:undefined} value={rule[key]} onChange={e=>updateForm({...f,custom_rules:f.custom_rules?.map(r=>r.id===rule.id?{...r,[key]:e.target.value}:r)})}/></Field>)}<Field label="Importance"><Select disabled={!editable} value={rule.severity} onChange={e=>updateForm({...f,custom_rules:f.custom_rules?.map(r=>r.id===rule.id?{...r,severity:e.target.value}:r)})}>{['info','warning','critical','emergency'].map(v=><option key={v}>{v}</option>)}</Select></Field><Field label="When balance is"><Select disabled={!editable} value={rule.condition} onChange={e=>updateForm({...f,custom_rules:f.custom_rules?.map(r=>r.id===rule.id?{...r,condition:e.target.value}:r)})}><option value="below">Below this amount</option><option value="above">Above this amount</option></Select></Field></div><Toggle disabled={!editable} label="Rule enabled" checked={rule.enabled} onChange={enabled=>updateForm({...f,custom_rules:f.custom_rules?.map(r=>r.id===rule.id?{...r,enabled}:r)})}/></div>)}{editable && <Button type="button" variant="outline" disabled={(f.custom_rules?.length ?? 0)>=20} onClick={()=>updateForm({...f,custom_rules:[...(f.custom_rules ?? []),{id:crypto.randomUUID().replaceAll('-','').slice(0,16),name:'',severity:'warning',condition:'below',threshold:'',enabled:true}]})}>+ Add custom alert</Button>}</div><details className="rounded-lg border border-line p-4"><summary className="cursor-pointer text-[13px] font-medium text-ink hover:text-brand-700">Other alerts and timing (optional)</summary><div className="mt-4 space-y-4">
      <Toggle disabled={!editable} label="Use stateful balance alerts" checked={f.advanced_alerts} onChange={(v) => updateForm({ ...f, advanced_alerts: v })} />
      <div className="grid sm:grid-cols-2 gap-3">
        {(['target_balance', 'maximum_balance', 'stale_after_hours', 'cooldown_minutes'] as const).map((key) => <Field key={key} label={({ target_balance: 'Target balance (minimum uses the account target above)', maximum_balance: 'Maximum balance (optional)', stale_after_hours: 'Balance freshness / stale period (hours)', cooldown_minutes: 'Change notification cooldown (minutes)' })[key]}><Input disabled={!editable} type="number" min={key.endsWith('balance') ? 0 : 1} step={key.endsWith('balance') ? '0.01' : '1'} value={f[key] ?? ''} onChange={(e) => updateForm({ ...f, [key]: key.endsWith('balance') ? e.target.value || null : +e.target.value })} /></Field>)}
        {(['alert_below_target', 'alert_above_target', 'alert_on_change', 'alert_on_stale', 'recovery_notifications'] as const).map((key) => <Toggle key={key} disabled={!editable} label={({ alert_below_target: 'Below target', alert_above_target: 'Above maximum / target', alert_on_change: 'Balance changes', alert_on_stale: 'Balance not updated', recovery_notifications: 'Recovery notifications' })[key]} checked={f[key]} onChange={(v) => updateForm({ ...f, [key]: v })} />)}
      </div>
      </div></details><p className="text-[12.5px] text-muted">Uses the email enablement and recipients configured above. Stale notifications report missing updates without presenting a stale balance as current.</p>
      {editable && <Button type="submit" loading={save.isPending}>Save alert rules</Button>}
    </form>}
    <div className="mt-5 -mx-5 -mb-5 border-t border-line"><DataTable rows={history.data} loading={history.isLoading} error={history.error} rowKey={(r) => r.id} ariaLabel="Balance alert history"
      toolbar={{ search: { placeholder: 'Search alert history' }, exportName: 'balance-alert-history' }} pageSize={20} columns={[
      { key: 'type', header: 'Alert', type: 'text', mobile: 'title', hideable: false, fill: true, sortable: true, filterable: true, cell: (r) => r.type.startsWith('custom:') ? f?.custom_rules?.find(rule=>`custom:${rule.id}`===r.type)?.name ?? 'Custom alert' : r.type.replaceAll('_', ' ') },
      { key: 'threshold', header: 'Threshold', type: 'money', align: 'left', cell: (r) => r.threshold ?? 'Not applicable' },
      { key: 'amount', header: 'Verified balance', type: 'money', align: 'left', cell: (r) => r.amount ?? 'Not available' },
      { key: 'time', header: 'Recorded', type: 'date', sortable: true, value: (r) => r.created_at, cell: (r) => new Date(r.created_at).toLocaleString('en-GB') },
      { key: 'recipient', header: 'Recipients', type: 'text', cell: (r) => r.recipients.join(', ') },
      { key: 'email', header: 'Delivery', type: 'status', filterable: true, cell: (r) => r.delivery_status },
      { key: 'state', header: 'State', type: 'status', mobile: 'meta', filterable: true, value: (r) => r.resolved_at ? 'Resolved' : 'Unresolved', cell: (r) => <Badge tone={r.resolved_at ? 'success' : 'warning'} dot>{r.resolved_at ? 'Resolved' : 'Unresolved'}</Badge> },
    ]} /></div>
  </Card>;
}
