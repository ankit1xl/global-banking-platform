import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { EvidenceImage } from '@/features/statements/EvidenceImage';
import { Button, Card, CardHeader } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { Money } from '@/components/Money';
import { request } from '@/services/http';
import { useAuth } from '@/stores/auth';
import { dateTime } from '@/utils/format';

interface Observation {
  available: boolean; amount?: string; currency?: string; captured_at?: string;
  screenshot_error?:string|null;
  target: string | null; below_target?: boolean | null; screenshot_available: boolean;
}

export function BankObservation({ accountId }: { accountId: string }) {
  const q = useQuery({ queryKey: ['bank-observation', accountId],
    queryFn: () => request<Observation>(`/accounts/${accountId}/bank-observation`), refetchInterval: 5000 });
  const can = useAuth((s) => s.can);
  const observation = q.data;
  useEffect(()=>{if(window.location.hash==='#bank-check')document.getElementById('bank-check')?.scrollIntoView({block:'start'});},[accountId]);
  return <div id="bank-check"><Card className="mb-4">
    <CardHeader title="Saved bank screenshots" subtitle="Balance and statement screen saved after verifying this account on the bank website." />
    {q.isError ? <Notice tone="warning" action={<Button size="sm" variant="outline" onClick={() => q.refetch()}>Retry</Button>}>Bank check could not load.</Notice>
      : !observation?.available ? <p className="text-[13px] text-muted">No bank screen saved yet. Run a bank check and approve its QR login.</p>
      : <div className="space-y-3">
        <div className="grid grid-cols-1 xs:grid-cols-2 gap-3">
          <div className="rounded-lg border border-line bg-surface-2/50 p-3"><p className="text-[12px] font-medium text-muted">Available balance</p><Money value={observation.amount!} currency={observation.currency!} className="block mt-0.5 text-xl font-semibold text-ink num" /></div>
          <div className="rounded-lg border border-line bg-surface-2/50 p-3"><p className="text-[12px] font-medium text-muted">Your target</p>{observation.target !== null
            ? <Money value={observation.target} currency={observation.currency!} className="block mt-0.5 text-xl font-semibold text-ink num" /> : <span className="block mt-0.5 text-sm text-muted">Not set</span>}</div>
        </div>
        {observation.below_target === true && <Notice tone="warning" title="Balance below target">This account's observed balance is below the target you set.</Notice>}
        {observation.below_target === false && <Notice title="Target met">This account's observed balance meets your target.</Notice>}
        {observation.target === null && <Notice>Set a minimum balance target below to enable low-balance alerts.</Notice>}
        <p className="text-[12.5px] text-muted">Checked {dateTime(observation.captured_at)} · Observed on bank page</p>
        {!observation.screenshot_available&&<Notice tone="warning">{observation.screenshot_error??'Bank screenshot is not available; run a new bank check.'}</Notice>}
        {observation.screenshot_available && can('statements:read') && <EvidenceImage path={`/accounts/${accountId}/bank-observation/screenshot`} title="Verified bank account screenshot" viewLabel="View bank screenshot" version={observation.captured_at} />}
      </div>}
  </Card></div>;
}
