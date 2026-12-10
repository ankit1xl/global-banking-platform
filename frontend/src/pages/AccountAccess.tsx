import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button, Field, Input, Select } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { PasswordField } from '@/features/auth/PasswordField';
import { passwordProblems, validateSetup, type SetupForm } from '@/features/auth/validation';
import { AuthLayout } from '@/layouts/AuthLayout';
import { errorText, useAction } from '@/hooks/useMutationToast';
import { authApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { useQueryClient } from '@tanstack/react-query';

const SignInLink = () => <p className="mt-5 text-center text-sm"><Link className="link" to="/login">Back to sign in</Link></p>;

function useLinkToken() {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token') ?? '');
  useEffect(() => {
    if (location.hash) navigate(`${location.pathname}${location.search}`, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return token;
}

export function Register() {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const india = ['Asia/Kolkata', 'Asia/Calcutta'].includes(timezone);
  const [f, setF] = useState<SetupForm>({ organisation: '', full_name: '', email: '', password: '', confirm: '',
    timezone, reporting_currency: india ? 'INR' : 'USD', country_code: india ? 'IN' : '' });
  const [message, setMessage] = useState('');
  const submit = useAction(async () => {
    const errors = validateSetup(f);
    if (Object.keys(errors).length) throw new Error(Object.values(errors)[0]);
    const { confirm: _confirm, ...body } = f;
    void _confirm;
    return authApi.register({ ...body, country_code: f.country_code || undefined });
  }, { onSuccess: (r) => { setMessage(r.message); setF((old) => ({ ...old, password: '', confirm: '' })); } });
  return <AuthLayout title="Create your workspace" subtitle="Your organisation gets its own private banking workspace.">
    {message ? <><Notice title="Check your email">{message} Verify your address before signing in.</Notice><SignInLink /></>
      : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(undefined); }}>
        {submit.error && <Notice tone="danger">{errorText(submit.error)}</Notice>}
        <Field label="Organisation name"><Input required minLength={2} maxLength={200} autoComplete="organization" value={f.organisation} onChange={(e) => setF({ ...f, organisation: e.target.value })} /></Field>
        <Field label="Full name"><Input required minLength={2} maxLength={200} autoComplete="name" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="Email address"><Input required type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <PasswordField label="Password" value={f.password} onChange={(password) => setF({ ...f, password })} />
        <PasswordField label="Confirm password" value={f.confirm} onChange={(confirm) => setF({ ...f, confirm })} />
        <p className="text-xs text-muted">Use 12–128 characters with uppercase, lowercase and a number.</p>
        <details className="rounded-xl border border-line p-3"><summary className="cursor-pointer text-sm">Workspace preferences</summary><div className="mt-3 space-y-3">
          <Field label="Reporting currency"><Select value={f.reporting_currency} onChange={(e) => setF({ ...f, reporting_currency: e.target.value })}>{['INR', 'USD', 'GBP', 'EUR', 'AUD', 'CAD', 'AED', 'SGD', 'JPY', 'CHF', 'SAR', 'ZAR', 'BRL'].map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Time zone"><Input required value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></Field>
          <Field label="Country code" hint="Optional, for example IN, US or GB."><Input maxLength={2} pattern="[A-Z]{2}" value={f.country_code} onChange={(e) => setF({ ...f, country_code: e.target.value.toUpperCase() })} /></Field>
        </div></details>
        <Button type="submit" loading={submit.isPending} className="w-full justify-center">Create workspace</Button>
        <SignInLink />
      </form>}
  </AuthLayout>;
}

function EmailRequest({ verification = false }: { verification?: boolean }) {
  const location = useLocation();
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '');
  const [message, setMessage] = useState('');
  const submit = useAction(() => verification ? authApi.resendVerification(email) : authApi.forgotPassword(email), {
    onSuccess: (r) => setMessage(r.message),
  });
  return <AuthLayout title={verification ? 'Verify your email' : 'Forgot your password?'}
    subtitle={verification ? 'Request a new verification link for your account.' : 'We will email a secure link to choose a new password.'}>
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(undefined); }}>
      {message && <Notice title="Check your email">{message}</Notice>}
      {submit.error && <Notice tone="danger">{errorText(submit.error)}</Notice>}
      <Field label="Email address"><Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Button className="w-full justify-center" type="submit" loading={submit.isPending}>{verification ? 'Send verification link' : 'Send reset link'}</Button>
    </form><SignInLink />
  </AuthLayout>;
}

export function ForgotPassword() { return <EmailRequest />; }

export function VerifyEmail() {
  const token = useLinkToken();
  const [message, setMessage] = useState('');
  const [requestNew, setRequestNew] = useState(false);
  const submit = useAction(() => authApi.verifyEmail(token), { onSuccess: (r) => setMessage(r.message) });
  if (!token || requestNew) return <EmailRequest verification />;
  return <AuthLayout title="Confirm your email" subtitle="Activate your private banking workspace.">
    {message ? <Notice title="Email verified">{message}</Notice> : <div className="space-y-4">
      <p className="text-sm text-muted">Confirm that you requested this account and own this email address.</p>
      {submit.error && <Notice tone="danger">{errorText(submit.error)} <Link className="link" to="/verify-email" onClick={() => setRequestNew(true)}>Request another link</Link></Notice>}
      <Button loading={submit.isPending} onClick={() => submit.mutate(undefined)}>Verify email</Button>
    </div>}<SignInLink />
  </AuthLayout>;
}

export function ResetPassword() {
  const token = useLinkToken();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const clear = useAuth((s) => s.clear);
  const cache = useQueryClient();
  const submit = useAction(async () => {
    if (passwordProblems(password).length) throw new Error(`Password needs ${passwordProblems(password).join(', ')}`);
    if (password !== confirm) throw new Error('Passwords do not match');
    return authApi.resetPassword(token, password);
  }, { onSuccess: (r) => { setPassword(''); setConfirm(''); clear(); cache.clear(); setMessage(r.message); } });
  return <AuthLayout title="Choose a new password" subtitle="Your existing sessions will be signed out after this reset.">
    {!token ? <Notice tone="warning">The reset link is missing. <Link className="link" to="/forgot-password">Request a new reset link</Link>.</Notice>
      : message ? <Notice title="Password updated">{message}</Notice>
      : <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(undefined); }}>
        {submit.error && <Notice tone="danger">{errorText(submit.error)} <Link className="link" to="/forgot-password">Request a new link</Link></Notice>}
        <PasswordField label="New password" value={password} onChange={setPassword} />
        <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} />
        <Button type="submit" loading={submit.isPending}>Reset password</Button>
      </form>}<SignInLink />
  </AuthLayout>;
}
