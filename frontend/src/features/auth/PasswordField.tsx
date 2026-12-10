import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Field, Input } from '@/components/ui/primitives';

export function PasswordField({ label, value, onChange, current = false }: {
  label: string; value: string; onChange: (value: string) => void; current?: boolean;
}) {
  const [show, setShow] = useState(false);
  const id = `password-${label.toLowerCase().replace(/\s/g, '-')}`;
  return <Field label={label} htmlFor={id}><div className="relative">
    <Input id={id} required maxLength={128} type={show ? 'text' : 'password'} value={value}
      autoComplete={current ? 'current-password' : 'new-password'} onChange={(e) => onChange(e.target.value)} className="pr-11" />
    <button type="button" aria-label={`${show ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-muted" onClick={() => setShow(!show)}>
      {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
    </button>
  </div></Field>;
}
