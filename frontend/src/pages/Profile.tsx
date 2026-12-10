import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, Field, Input } from '@/components/ui/primitives';
import { Notice, PageHeader } from '@/components/ui/layout';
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
    {me.error && <Notice tone="warning">{errorText(me.error)}</Notice>}
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader title="Account details" />
        <div className="space-y-4">
          <Field label="Full name"><Input readOnly value={user.full_name} /></Field>
          <Field label="Email address"><Input readOnly type="email" value={user.email} /></Field>
          <div><Badge>{user.is_platform_admin ? "Super Admin" : user.role_name}</Badge> <Badge tone={user.email_verified_at ? 'success' : 'neutral'}>{user.email_verified_at ? 'Email verified' : 'Email not yet verified'}</Badge></div>
          {user.email_verified_at && <p className="text-xs text-muted">Verified {dateTime(user.email_verified_at)}</p>}
          {!user.email_verified_at && <Button variant="outline" loading={verify.isPending} onClick={() => verify.mutate(undefined)}>Send verification email</Button>}
          {verificationMessage && <Notice>{verificationMessage}</Notice>}
          {verify.error && <Notice tone="danger">{errorText(verify.error)}</Notice>}
          {!user.is_platform_admin && me.data?.organisation && <div className="rounded-xl border border-line p-4 space-y-1">
            <p className="text-xs text-muted">YOUR WORKSPACE</p><p className="font-semibold">{me.data.organisation.name}</p>
            <p className="text-sm text-muted">{me.data.organisation.reporting_currency} · {me.data.organisation.timezone}</p>
            <p className="text-xs text-muted">Workspace data belongs to this organisation.</p>
          </div>}
        </div>
      </Card>
      <Card><CardHeader title="Change password" subtitle="Changing your password signs out all existing sessions." />
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); change.mutate(undefined); }}>
          {change.error && <Notice tone="danger">{errorText(change.error)}</Notice>}
          <PasswordField label="Current password" current value={current} onChange={setCurrent} />
          <PasswordField label="New password" value={password} onChange={setPassword} />
          <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} />
          <p className="text-xs text-muted">Use 12–128 characters with uppercase, lowercase and a number.</p>
          <Button type="submit" loading={change.isPending}>Update password</Button>
        </form>
      </Card>
    </div>
  </>;
}
