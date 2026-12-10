import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Card, Field, Input } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { request } from '@/services/http';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { passwordProblems } from '@/features/auth/validation';

export default function AcceptInvitation() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const accept = useAction(() => request('/users/invitation/accept', { method: 'POST', body: { token, password } }),
    { success: 'Invitation accepted', onSuccess: () => { window.history.replaceState(null, '', '/accept-invitation'); setPassword(''); setConfirm(''); } });
  return <main className="max-w-lg mx-auto p-6 mt-16"><Card><h1 className="text-xl font-semibold mb-4">Accept your invitation</h1>
    {accept.isSuccess ? <Notice>Your account is ready. <Link to="/login" className="link">Sign in</Link></Notice> : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); accept.mutate(undefined); }}>
      {accept.error && <Notice tone="danger">{errorText(accept.error)}</Notice>}
      <Field label="New password" hint="Use at least 12 characters with uppercase, lowercase and a number."><Input required type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      <Field label="Confirm password"><Input required type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
      <Button type="submit" loading={accept.isPending} disabled={!token || password !== confirm || passwordProblems(password).length > 0}>Activate account</Button>
    </form>}</Card></main>;
}
