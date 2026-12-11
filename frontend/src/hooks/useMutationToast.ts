import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { ApiError } from '@/services/http';
import { toast } from '@/stores/ui';

/** Mutation with consistent success/error toasts and cache invalidation. */
export function useAction<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>, opts: {
  success?: string | ((r: TResult) => string);
  invalidate?: QueryKey[];
  onSuccess?: (r: TResult) => void;
} = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      opts.invalidate?.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      if (opts.success) toast({ kind: 'success', title: typeof opts.success === 'function' ? opts.success(r) : opts.success });
      opts.onSuccess?.(r);
    },
    onError: (e) => toast({ kind: 'error', title: e instanceof ApiError && e.status === 422 ? 'Please check the form' : 'Could not complete action', body: errorText(e) ?? 'Please try again.' }),
  });
}

export function errorText(e: unknown): string | null {
  if (!e) return null;
  if (e instanceof ApiError) {
    if (e.message !== 'Request validation failed') return e.message;
    if (Array.isArray(e.details) && e.details.length) {
      const names: Record<string, string> = { account_ids: 'Bank accounts', name: 'Schedule name', start_date: 'Start date', start_time: 'Run time',
        timezone: 'Time zone', daily_time: 'Run time', recipients: 'Recipients', window_start: 'Execution window start', window_end: 'Execution window end',
        max_attempts: 'Maximum attempts', retry_delay_seconds: 'Retry delay', timeout_seconds: 'Execution timeout', country: 'Country' };
      return e.details.slice(0, 3).map((item) => {
        const d = item as { loc?: (string | number)[]; msg?: string; type?: string };
        const key = (d.loc ?? []).find((x) => typeof x === 'string' && x !== 'body' && x !== 'query') as string | undefined;
        if (key === 'bic') return 'SWIFT / BIC should have 8 or 11 letters and numbers, for example HDFCINBB. You can also leave it empty.';
        if (key === 'supported_currencies') return 'Use three-letter currency codes such as INR, AED or USD.';
        if (key === 'website') return 'Enter the bank website, for example https://www.example-bank.com, or leave it empty.';
        if (key === 'country_code') return 'Choose a country from the list.';
        if (key === 'account_ids') return 'Select at least one valid bank account.';
        if (key === 'start_date') return 'Choose a valid start date.';
        if (key === 'start_time' || key === 'daily_time') return 'Choose a valid run time.';
        if (d.type === 'extra_forbidden') return 'This form is out of date. Refresh the page and try again.';
        return `${names[key ?? ''] ?? key?.replaceAll('_', ' ') ?? 'Form'}: ${(d.msg ?? 'Please check this value.').replace(/^Value error, /, '')}`;
      }).join(' ');
    }
    return e.message;
  }
  return e instanceof Error ? e.message : 'Please try again.';
}
