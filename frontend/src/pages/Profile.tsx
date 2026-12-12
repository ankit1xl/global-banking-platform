import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, KeyRound, MailCheck } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, Field, Initials, Input } from '@/components/ui/primitives';
import { KeyValue, Notice, PageHeader } from '@/components/ui/layout';
import { PasswordField } from '@/features/auth/PasswordField';
import { passwordProblems } from '@/features/auth/validation';
import { errorText, useAction } from '@/hooks/useMutationToast';
import { authApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { dateTime } from '@/utils/format';

export default function Profile() {
  const saved = useAuth((s) => s.user);
  const clear = useAuth((s) => s.clear);
  const me = useQuery({ queryKey: ['my-profile'], queryFn: authApi.me });
  const user = me.data?.user ?? saved;
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [verificationMessage, setVerificationMessage] = useState('');
  const navigate = useNavigate();
  const cache = useQueryClient();
  const verify = useAction(() => authApi.resendVerification(user!.email), { onSuccess: (r) => setVerificationMessage(r.message) });
  const change = useAction(async () => {
    if (passwordProblems(password).length) throw new Error(`Password needs ${passwordProblems(password).join(', ')}`);
    if (password !== confirm) throw new Error('Passwords do not match');
    await authApi.changePassword(current, password);
  }, { onSuccess: () => {
    setCurrent(''); setPassword(''); setConfirm(''); clear(); cache.clear();
    navigate('/login', { replace: true, state: { message: 'Password updated. Sign in again with your new password.' } });
  } });
  if (!user) return null;
  return <>
    <PageHeader title="My profile" subtitle={user.is_platform_admin ? "Your platform administrator account and sign-in security." : "Your account, workspace and sign-in security."} />
    {me.error && <Notice tone="warning" className="mb-4">{errorText(me.error)}</Notice>}
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <Card>
          <div className="flex items-start gap-4">
            <Initials name={user.full_name} size="lg" className="rounded-full" />
            <div className="min-w-0 flex-1">
              <h2 className="text-[17px] font-semibold text-ink truncate">{user.full_name}</h2>
              <p className="text-[13px] text-muted truncate">{user.email}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <Badge tone="brand">{user.is_platform_admin ? "Super Admin" : user.role_name}</Badge>
                <Badge tone={user.email_verified_at ? 'success' : 'neutral'} dot>{user.email_verified_at ? 'Email verified' : 'Email not yet verified'}</Badge>
              </div>
            </div>
          </div>
          <div className="mt-5 space-y-4">
            <Field label="Full name"><Input readOnly value={user.full_name} /></Field>
            <Field label="Email address"><Input readOnly type="email" value={user.email} /></Field>
            {user.email_verified_at && <p className="text-xs text-muted inline-flex items-center gap-1.5"><MailCheck className="h-3.5 w-3.5 text-olive-600" aria-hidden />Verified {dateTime(user.email_verified_at)}</p>}
            {!user.email_verified_at && <Button variant="outline" loading={verify.isPending} onClick={() => verify.mutate(undefined)}>Send verification email</Button>}
            {verificationMessage && <Notice>{verificationMessage}</Notice>}
            {verify.error && <Notice tone="danger">{errorText(verify.error)}</Notice>}
          </div>
        </Card>
        {!user.is_platform_admin && me.data?.organisation && <Card>
          <CardHeader icon={<Building2 className="h-4 w-4" />} title="Your workspace" subtitle="Workspace data belongs to this organisation." />
          <KeyValue cols={3} items={[{ label: 'Organisation', value: me.data.organisation.name }, { label: 'Reporting currency', value: me.data.organisation.reporting_currency }, { label: 'Time zone', value: me.data.organisation.timezone }]} />
        </Card>}
      </div>
      <Card><CardHeader icon={<KeyRound className="h-4 w-4" />} title="Change password" subtitle="Changing your password signs out all existing sessions." />
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); change.mutate(undefined); }}>
          {change.error && <Notice tone="danger">{errorText(change.error)}</Notice>}
          <PasswordField label="Current password" current value={current} onChange={setCurrent} />
          <PasswordField label="New password" value={password} onChange={setPassword} strength />
          <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} />
          <div className="-mx-5 -mb-5 flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-line bg-surface-2/60 px-5 py-3">
            <p className="text-[12.5px] text-muted">Use 12–128 characters with uppercase, lowercase and a number.</p>
            <Button type="submit" loading={change.isPending}>Update password</Button>
          </div>
        </form>
      </Card>
    </div>
  </>;
}
