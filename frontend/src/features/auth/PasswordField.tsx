import clsx from 'clsx';
import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Field, Input } from '@/components/ui/primitives';
import { passwordStrength } from '@/features/auth/validation';

/** Password input with a show/hide toggle and an optional strength meter (display only; validation is unchanged). */
export function PasswordField({ label, value, onChange, current = false, strength = false, error, hint, autoFocus }: {
  label: string; value: string; onChange: (value: string) => void; current?: boolean; strength?: boolean; error?: string | null; hint?: string; autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  const id = `password-${label.toLowerCase().replace(/\s/g, '-')}`;
  const level = strength && value ? passwordStrength(value) : 0;
  return <Field label={label} htmlFor={id} error={error} hint={hint}><div className="relative">
    <Input id={id} required maxLength={128} type={show ? 'text' : 'password'} value={value} autoFocus={autoFocus}
      autoComplete={current ? 'current-password' : 'new-password'} onChange={(e) => onChange(e.target.value)} className="pr-11" aria-invalid={!!error || undefined} />
    <button type="button" aria-label={`${show ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted hover:text-ink hover:bg-surface-2" onClick={() => setShow(!show)}>
      {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
    </button>
    {strength && <div className="mt-2 flex gap-1" aria-hidden>
      {[1, 2, 3, 4].map((i) => <span key={i} className={clsx('h-1 flex-1 rounded-full transition-colors', i <= level
        ? ['', 'bg-danger-500', 'bg-amber-400', 'bg-olive-500', 'bg-olive-600'][level] : 'bg-line')} />)}
    </div>}
  </div></Field>;
}
