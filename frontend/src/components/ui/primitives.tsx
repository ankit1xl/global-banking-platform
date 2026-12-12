/* featureos:table-standard-format1@1.8.2 */
import clsx from 'clsx';
import { Loader2 } from 'lucide-react';
import { cloneElement, isValidElement, useId, forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { statusTone, type Tone } from '@/utils/status';

/* ---------- Button ----------
 * primary    main action on a page (one per view where possible)
 * secondary  supporting actions (Edit, Configure, Filter, Preview)
 * outline    infrequent actions
 * ghost      table / inline controls
 * danger     destructive operations ("destructive" is accepted as an alias)
 * success    kept for existing confirm flows
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'destructive' | 'success' | 'outline' | 'link';
type Size = 'xs' | 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-900 shadow-sm dark:bg-brand-500 dark:hover:bg-brand-400 dark:text-white',
  secondary: 'bg-surface-2 text-ink border border-line hover:bg-line/60 hover:border-line-strong',
  outline: 'border border-line bg-surface text-ink hover:bg-surface-2 hover:border-line-strong',
  ghost: 'text-muted hover:text-ink hover:bg-surface-2',
  link: 'text-brand-600 hover:text-brand-700 hover:underline underline-offset-2 px-0 h-auto dark:text-brand-300',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 shadow-sm',
  destructive: 'bg-danger-600 text-white hover:bg-danger-700 shadow-sm',
  success: 'bg-olive-600 text-white hover:bg-olive-700 shadow-sm',
};
const SIZES: Record<Size, string> = {
  xs: 'h-7 px-2 text-[12px] gap-1 rounded-md', sm: 'h-8 px-3 text-[13px] gap-1.5', md: 'h-9 px-3.5 text-sm gap-2', lg: 'h-10 px-4 text-sm gap-2',
  icon: 'h-9 w-9 justify-center', 'icon-sm': 'h-8 w-8 justify-center',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  /** Icon rendered after the label. */
  trailingIcon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading, icon, trailingIcon, className, children, disabled, type = 'button', ...rest }, ref) {
  const iconOnly = size === 'icon' || size === 'icon-sm';
  if (iconOnly && !rest['aria-label'] && !rest.title && import.meta.env.DEV) {
    console.warn('Icon-only Button needs an aria-label or title for accessibility.');
  }
  return (
    <button ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined}
      className={clsx('inline-flex items-center rounded-lg font-medium transition-colors select-none whitespace-nowrap',
        'disabled:opacity-55 disabled:cursor-not-allowed', VARIANTS[variant], SIZES[size], className)}
      {...rest}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden /> : icon}
      {children}
      {!loading && trailingIcon}
    </button>
  );
});

/** Compact icon-only button with a required accessible name; the label doubles as a native tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'size'> & { label: string; size?: 'icon' | 'icon-sm' }>(
  function IconButton({ label, size = 'icon-sm', variant = 'ghost', icon, children, ...rest }, ref) {
    return <Button ref={ref} size={size} variant={variant} aria-label={label} title={label} icon={icon ?? children} {...rest} />;
  });

/* ---------- Badge ---------- */
const TONES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800/60 dark:text-slate-300 dark:ring-slate-700',
  brand: 'bg-brand-50 text-brand-700 ring-brand-200 dark:bg-brand-900/50 dark:text-brand-200 dark:ring-brand-800',
  success: 'bg-olive-50 text-olive-700 ring-olive-200 dark:bg-olive-900/30 dark:text-olive-300 dark:ring-olive-800',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-900/25 dark:text-amber-300 dark:ring-amber-800/60',
  danger: 'bg-danger-50 text-danger-700 ring-danger-200 dark:bg-danger-700/20 dark:text-red-300 dark:ring-danger-700/50',
  info: 'bg-accent-50 text-accent-700 ring-accent-200 dark:bg-accent-700/20 dark:text-accent-300 dark:ring-accent-700/50',
  demo: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-200 dark:bg-fuchsia-900/25 dark:text-fuchsia-300 dark:ring-fuchsia-800/60',
};

export function Badge({ tone = 'neutral', children, className, dot, title }: { tone?: Tone; children: ReactNode;
  className?: string; dot?: boolean; title?: string }) {
  return (
    <span title={title} className={clsx('inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ring-1 ring-inset',
      'whitespace-nowrap leading-4', TONES[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" aria-hidden />}
      {children}
    </span>
  );
}

export function StatusBadge({ status, className }: { status: string | null | undefined; className?: string }) {
  const [tone, label] = statusTone(status);
  return <Badge tone={tone} dot className={className}>{label}</Badge>;
}

export function DemoBadge({ show = true, label = 'DEMO' }: { show?: boolean; label?: string }) {
  if (!show) return null;
  return <Badge tone="demo" className="tracking-wide font-semibold">{label}</Badge>;
}

/* ---------- Card ---------- */
export function Card({ className, children, padded = true }: { className?: string; children: ReactNode; padded?: boolean }) {
  return <div className={clsx('card', padded && 'p-5', className)}>{children}</div>;
}

export function CardHeader({ title, subtitle, action, icon, className }: { title: ReactNode; subtitle?: ReactNode;
  action?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex items-start justify-between gap-3 mb-4', className)}>
      <div className="flex items-start gap-3 min-w-0">
        {icon && <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">{icon}</div>}
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold text-ink leading-tight">{title}</h3>
          {subtitle && <p className="text-[13px] text-muted mt-0.5 leading-relaxed">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
}

/** Thin divider with an optional centred label. */
export function Divider({ label, className }: { label?: ReactNode; className?: string }) {
  if (!label) return <hr className={clsx('border-line', className)} />;
  return (
    <div className={clsx('flex items-center gap-3 text-[12px] text-muted', className)} role="separator">
      <span className="h-px flex-1 bg-line" /><span>{label}</span><span className="h-px flex-1 bg-line" />
    </div>
  );
}

/* ---------- Skeleton / Spinner ---------- */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div className={clsx('relative overflow-hidden rounded-md bg-line/60', className)} aria-hidden>
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-white/40 to-transparent dark:via-white/5" />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={clsx('h-5 w-5 animate-spin text-brand-500', className)} aria-label="Loading" />;
}

/* ---------- Form controls ---------- */
export function Field({ label, hint, error, children, htmlFor, required, className }: { label: string; hint?: ReactNode;
  error?: string | null; children: ReactNode; htmlFor?: string; required?: boolean; className?: string }) {
  const generatedId = useId();
  const control = isValidElement<{ id?: string; 'aria-invalid'?: boolean }>(children) ? children : null;
  const controlId = htmlFor ?? control?.props.id ?? generatedId;
  const associate = !htmlFor && control && (typeof control.type !== 'string' || ['input', 'select', 'textarea'].includes(control.type));
  return (
    <div className={className}>
      <label htmlFor={controlId} className="label">{label}{required && <span className="text-danger-600" aria-hidden> *</span>}</label>
      {associate ? cloneElement(control, { id: controlId, ...(error ? { 'aria-invalid': true } : {}) }) : children}
      {error ? <p className="mt-1 text-xs text-danger-600 dark:text-red-400" role="alert">{error}</p>
        : hint ? <p className="mt-1 text-xs text-muted leading-relaxed">{hint}</p> : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...rest }, ref) {
  return <input ref={ref} className={clsx('input', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={clsx('input pr-8 appearance-none bg-no-repeat bg-[right_0.6rem_center] bg-[length:14px]',
      "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 24 24' stroke='%23888'%3E%3Cpath stroke-linecap='round' stroke-linejoin='round' stroke-width='2' d='M6 9l6 6 6-6'/%3E%3C/svg%3E\")]",
      className)} {...rest}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...rest }, ref) {
  return <textarea ref={ref} className={clsx('input h-auto py-2 min-h-[80px]', className)} {...rest} />;
});

export function Toggle({ checked, onChange, disabled, label, size = 'md' }: { checked: boolean;
  onChange: (v: boolean) => void; disabled?: boolean; label: string; size?: 'sm' | 'md' | 'lg' }) {
  const dims = { sm: ['h-5 w-9', 'h-4 w-4', 'translate-x-4'], md: ['h-6 w-11', 'h-5 w-5', 'translate-x-5'],
    lg: ['h-8 w-[60px]', 'h-7 w-7', 'translate-x-7'] }[size];
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={clsx('relative inline-flex shrink-0 items-center rounded-full p-0.5 transition-colors',
        'disabled:opacity-50 disabled:cursor-not-allowed', dims[0],
        checked ? 'bg-brand-600 dark:bg-brand-500' : 'bg-slate-300 dark:bg-slate-600')}>
      <span className={clsx('rounded-full bg-white shadow transition-transform', dims[1], checked ? dims[2] : 'translate-x-0')} />
    </button>
  );
}

export function Checkbox({ checked, onChange, label, indeterminate }: { checked: boolean; onChange: (v: boolean) => void;
  label: string; indeterminate?: boolean }) {
  return (
    <input type="checkbox" aria-label={label} checked={checked}
      ref={(el) => { if (el) el.indeterminate = !!indeterminate && !checked; }}
      onChange={(e) => onChange(e.target.checked)}
      className="h-4 w-4 rounded border-line-strong text-brand-600 focus:ring-brand-500 accent-brand-700 cursor-pointer" />
  );
}

/** Circular initials avatar used for banks, users and organisations when no logo is available. */
export function Initials({ name, className, size = 'md' }: { name: string; className?: string; size?: 'sm' | 'md' | 'lg' }) {
  const text = name.split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?';
  const dims = { sm: 'h-7 w-7 text-[11px]', md: 'h-9 w-9 text-[12px]', lg: 'h-11 w-11 text-sm' }[size];
  return (
    <span aria-hidden className={clsx('inline-flex shrink-0 items-center justify-center rounded-lg bg-brand-50 font-semibold text-brand-700',
      'ring-1 ring-inset ring-brand-100 dark:bg-brand-900/40 dark:text-brand-200 dark:ring-brand-800', dims, className)}>{text}</span>
  );
}
