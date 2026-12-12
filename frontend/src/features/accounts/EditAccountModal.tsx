import { request } from '@/services/http';
import { useAuth } from '@/stores/auth';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Field, Input, Select } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/layout';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { accountsApi, institutionsApi } from '@/services/api';
import type { Account } from '@/types/api';

export function EditAccountModal({ account, onClose, onDisable }: { account: Account; onClose: () => void; onDisable?: () => void }) {
  const can = useAuth((s)=>s.can);
  const [automatic,setAutomatic]=useState(account.automation_enabled);
  const [notifications,setNotifications]=useState<boolean|null>(null);
  const monitoring=useQuery({queryKey:['monitoring',account.id],queryFn:()=>request<{email_enabled:boolean}>(`/accounts/${account.id}/monitoring`)});
  const [f, setF] = useState({ nickname: account.nickname, holder_name: account.holder_name ?? '', account_type: account.account_type,
    institution_id: account.institution.id, country_code: account.country_code, currency: account.currency, timezone: account.timezone ?? 'UTC', notes: account.notes ?? '', account_number: '',
    low_balance_threshold: account.low_balance_threshold ?? '', sync_schedule: account.sync_schedule ?? '', statement_period: account.statement_period });
  const banks = useQuery({ queryKey: ['edit-account-banks', f.country_code], queryFn: () => institutionsApi.list({ country: f.country_code, page_size: 200 }) });
  const save = useAction(() => { const { account_number, ...values } = f; return accountsApi.update(account.id, { ...values, ...(can('automation:manage') ? {automation_enabled:automatic} : {}), ...(notifications === null ? {} : {email_notifications_enabled:notifications}), low_balance_threshold: f.low_balance_threshold || null, sync_schedule: f.sync_schedule || null, ...(account_number ? { account_number } : {}) }); },
    { success: 'Account updated', invalidate: [['accounts'], ['account', account.id]], onSuccess: onClose });
  return <Modal open onClose={onClose} size="lg" title={`Edit ${account.nickname}`} description={`${account.institution.name} · ${account.account_number_masked}`}
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button>{onDisable && <Button variant="outline" className="text-danger-600 hover:bg-danger-50 dark:text-red-400 dark:hover:bg-danger-700/20" onClick={onDisable}>Disable account?</Button>}<Button type="submit" form="edit-account" loading={save.isPending}>Save account</Button></>}>
    <form id="edit-account" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
      <Notice>Account history is preserved. Currency changes are blocked after financial records exist. Current number: {account.account_number_masked}. Leave the replacement number blank to keep it.</Notice>
      <section aria-label="Account identity" className="space-y-3"><p className="eyebrow">Account</p>
      <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Bank"><Select value={f.institution_id} onChange={(e) => setF({ ...f, institution_id: e.target.value })}>
        <option value={account.institution.id}>{account.institution.name}</option>{banks.data?.items.filter((b) => b.id !== account.institution.id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </Select></Field>
      {(['nickname', 'holder_name', 'country_code', 'currency', 'timezone', 'notes', 'account_number'] as const).map((key) => <Field key={key} className={key === 'notes' ? 'sm:col-span-2' : undefined} label={({ nickname: 'Display name', holder_name: 'Account holder', country_code: 'Country (ISO code)', currency: 'Currency', timezone: 'Preferred time zone', notes: 'Description', account_number: 'Replacement account number' })[key]}>
        <Input required={['nickname', 'country_code', 'currency', 'timezone'].includes(key)} autoComplete="off" value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} /></Field>)}
      <Field label="Account type"><Select value={f.account_type} onChange={(e) => setF({ ...f, account_type: e.target.value })}>{['current', 'savings', 'deposit', 'credit_card', 'loan', 'escrow', 'other'].map((v) => <option key={v}>{v}</option>)}</Select></Field>
      </div></section>
      <section aria-label="Monitoring and schedule" className="space-y-3 border-t border-line pt-4"><p className="eyebrow">Monitoring &amp; schedule</p>
      <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Minimum balance target"><Input type="number" min={0} step="0.01" value={f.low_balance_threshold} onChange={(e) => setF({ ...f, low_balance_threshold: e.target.value })} /></Field>
      <Field label="Statement period"><Select value={f.statement_period} onChange={(e) => setF({ ...f, statement_period: e.target.value })}>{['daily', 'weekly', 'monthly', 'quarterly'].map((v) => <option key={v}>{v}</option>)}</Select></Field>
      <Field className="sm:col-span-2" label="Own cron schedule (optional)" hint="Named schedules in Automation take precedence."><Input className="font-mono" value={f.sync_schedule} onChange={(e) => setF({ ...f, sync_schedule: e.target.value })} /></Field>
      </div></section>
      <div className="space-y-3 rounded-lg border border-line bg-surface-2/50 p-4"><p className="text-sm font-medium text-ink">Account status: active</p><p className="text-xs text-muted">Connection and authentication status are managed separately. Disabling an account preserves its financial history.</p><label className="flex gap-2.5 items-center text-sm"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" disabled={!can('automation:manage')} checked={automatic} onChange={(e)=>setAutomatic(e.target.checked)} />Allow scheduled checks when this bank is connected</label><label className="flex gap-2.5 items-center text-sm"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" disabled={!monitoring.data} checked={notifications ?? monitoring.data?.email_enabled ?? false} onChange={(e)=>setNotifications(e.target.checked)} />Balance alert email notifications</label></div>
    </form>
  </Modal>;
}
