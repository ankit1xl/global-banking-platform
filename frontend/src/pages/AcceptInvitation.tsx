import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { PasswordField } from '@/features/auth/PasswordField';
import { AuthLayout } from '@/layouts/AuthLayout';
import { request } from '@/services/http';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { passwordProblems } from '@/features/auth/validation';

export default function AcceptInvitation() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const accept = useAction(() => request('/users/invitation/accept', { method: 'POST', body: { token, password } }),
    { success: 'Invitation accepted', onSuccess: () => { window.history.replaceState(null, '', '/accept-invitation'); setPassword(''); setConfirm(''); } });
  const problems = password ? passwordProblems(password) : [];
  const mismatch = confirm.length > 0 && confirm !== password;
  return <AuthLayout title="Accept your invitation" subtitle="Choose a password to activate your account."
    footer={<>Already activated? <Link className="link" to="/login">Sign in</Link></>}>
    {accept.isSuccess ? <div className="text-center py-4">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-olive-50 text-olive-600 dark:bg-olive-900/30 dark:text-olive-300"><CheckCircle2 className="h-6 w-6" /></div>
      <Notice tone="success">Your account is ready. <Link to="/login" className="link">Sign in</Link></Notice>
    </div> : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); accept.mutate(undefined); }}>
      {!token && <Notice tone="warning">This invitation link is missing its token. Open the link from your email again or ask for a new invitation.</Notice>}
      {accept.error && <Notice tone="danger">{errorText(accept.error)}</Notice>}
      <PasswordField label="New password" value={password} onChange={setPassword} strength hint="Use at least 12 characters with uppercase, lowercase and a number."
        error={problems.length ? `Needs ${problems.join(', ')}` : null} autoFocus />
      <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} error={mismatch ? 'Passwords do not match' : null} />
      <Button type="submit" size="lg" className="w-full justify-center" loading={accept.isPending} disabled={!token || password !== confirm || passwordProblems(password).length > 0}>Activate account</Button>
    </form>}
  </AuthLayout>;
}
