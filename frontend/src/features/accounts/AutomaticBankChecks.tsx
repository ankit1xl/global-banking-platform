import { Link } from 'react-router-dom';
import { CalendarClock } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Card, CardHeader } from '@/components/ui/primitives';
import { automationApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import { dateTime } from '@/utils/format';
import type { Account } from '@/types/api';

export function AutomaticBankChecks({ account }: { account: Account }) {
  const can = useAuth((s) => s.can);
  const q = useQuery({ queryKey: ['automation'], queryFn: automationApi.overview, enabled: can('automation:read') });
  const next = account.automation?.next_sync_at;
  const on = !!q.data?.settings.master_enabled && !q.data.settings.paused && account.automation_enabled && !account.automation_paused && !!next;
  return <Card className="mb-4"><CardHeader title="Automatic bank checks" icon={<CalendarClock className="h-4 w-4" />} action={<Badge tone={on ? 'success' : 'neutral'} dot>{on ? 'Schedule on' : 'Schedule off'}</Badge>} />
    <p className="text-[13px] text-ink"><span className="text-muted">Next check:</span> {on && next ? dateTime(next) : 'No started schedule'}</p>
    <p className="text-[13px] text-muted mt-2">Set up and manage this account's schedule in Automation. Saving keeps it stopped; Start requires your confirmation.</p>
    {can('automation:read') && <Link className="link inline-block mt-3" to={`/automation?account_id=${account.id}`}>Set up or view schedule</Link>}
  </Card>;
}
