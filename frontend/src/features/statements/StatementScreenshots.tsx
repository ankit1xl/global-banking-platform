import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Card, CardHeader, StatusBadge } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { statementsApi } from '@/services/api';
import { dateTime } from '@/utils/format';
import { EvidenceImage } from './EvidenceImage';

export function StatementScreenshots({ accountId }: { accountId: string }) {
  const q = useQuery({ queryKey: ['statement-screenshots', accountId],
    queryFn: () => statementsApi.list({ account_id: accountId, page_size: 6 }), refetchInterval: 10000 });
  return <Card className="mb-4"><CardHeader title="Statement screenshots" subtitle="Captured on the official bank statement page during download. Open a statement to see its original file and processing result." />
    {q.isError ? <Notice tone="warning">Statement screenshots could not load. Refresh to retry.</Notice>
      : q.isLoading ? <p role="status" className="text-sm text-muted">Loading statement screenshots...</p>
      : <div className="grid gap-4 md:grid-cols-2">{q.data?.items?.map((s) => <div key={s.id} className="rounded-xl border border-line bg-surface-2/40 p-4 space-y-3">
        <div className="flex items-start justify-between gap-3"><Link className="link font-medium break-all" to={`/statements/${s.id}`}>{s.file?.original_filename ?? 'Bank statement'}</Link><StatusBadge status={s.processing_status} /></div>
        <p className="text-xs text-muted">{dateTime(s.created_at)}</p>
        {s.bank_screenshot_available ? <EvidenceImage path={`/statements/${s.id}/screenshot?source=bank`} title="Bank statement screen" />
          : <p className="text-sm text-muted">No bank screenshot was saved with this statement. <Link className="link" to={`/statements/${s.id}`}>Open statement</Link></p>}
      </div>)}{!q.data?.items?.length && <p className="text-sm text-muted">No statements imported yet. Screenshots appear here after the bank statement download finishes.</p>}</div>}
  </Card>;
}
