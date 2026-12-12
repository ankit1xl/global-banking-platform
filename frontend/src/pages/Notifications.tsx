/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertTriangle, Bell, CheckCheck, CheckCircle2, Download, Info, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Card, CardHeader, Input, Select, Toggle } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/Modal';
import { request } from '@/services/http';
import type { Page, Notification } from '@/types/api';
import { DataTable, Pagination, TableToolbar, colName, columnValue, downloadCsv, type Column } from '@/components/ui/DataTable';
import { PageHeader, Tabs } from '@/components/ui/layout';
import { EmptyState, TableSkeleton } from '@/components/ui/States';
import { useAction } from '@/hooks/useMutationToast';
import { notificationsApi } from '@/services/api';
import { relative } from '@/utils/format';

const ICON = { info: Info, success: CheckCircle2, warning: AlertTriangle, error: XCircle };
const TONE = { info: 'text-accent-700 bg-accent-50 dark:text-accent-300 dark:bg-accent-700/20', success: 'text-olive-700 bg-olive-50 dark:text-olive-300 dark:bg-olive-900/30',
  warning: 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-900/30', error: 'text-danger-700 bg-danger-50 dark:text-red-300 dark:bg-danger-700/20' };
const PREF_LABELS: Record<string, string> = {
  sync_success: 'Successful synchronisation', connection_failed: 'Failed connections', auth_required: 'Authentication required',
  statement_missing: 'Missing statements', low_balance: 'Low-balance thresholds', reconciliation_mismatch: 'Reconciliation mismatches',
  duplicate_transaction: 'Duplicate transactions', job_failed: 'Failed background jobs', report_ready: 'Reports ready',
};
const PREF_GROUPS: { title: string; subtitle: string; keys: string[] }[] = [
  { title: 'Bank connections & sync', subtitle: 'Results of automatic checks and connection health.', keys: ['sync_success', 'connection_failed', 'auth_required', 'statement_missing', 'job_failed'] },
  { title: 'Balances & transactions', subtitle: 'Threshold breaches and data-quality signals.', keys: ['low_balance', 'reconciliation_mismatch', 'duplicate_transaction'] },
  { title: 'Reports', subtitle: 'Generated and scheduled reports.', keys: ['report_ready'] },
];

export default function Notifications() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<'all' | 'unread' | 'read' | 'prefs'>('all');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [matching, setMatching] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const filters = { search, type: kind, read: tab === 'unread' ? 'unread' : tab === 'read' ? 'read' : '', date_from: from || undefined, date_to: to || undefined };
  const clearSelection = () => { setSelected([]); setMatching(false); };
  const bulk = useAction((action: 'delete' | 'read') => request('/notification-inbox/bulk', { method: 'POST', body: { action, ids: selected, all_matching: matching, filters } }),
    { invalidate: [['notifications']], success: 'Notification selection updated', onSuccess: () => { clearSelection(); setDeleting(false); } });
  const list = useQuery({ queryKey: ['notifications', tab, page, filters], enabled: tab !== 'prefs', refetchInterval: 30_000,
    queryFn: () => request<Page<Notification> & { unread?: number }>('/notification-inbox', { query: { ...filters, page, page_size: 30 } }) });
  const prefs = useQuery({ queryKey: ['notification-prefs'], queryFn: notificationsApi.prefs, enabled: tab === 'prefs' });
  const readAll = useAction(() => notificationsApi.readAll(), { invalidate: [['notifications']], success: 'All marked as read' });
  const read = useAction((id: string) => notificationsApi.read(id), { invalidate: [['notifications']] });
  const savePrefs = useAction((p: Record<string, boolean>) => notificationsApi.savePrefs(p), { invalidate: [['notification-prefs']], success: 'Preferences saved' });
  const pageSelected = !!list.data?.items.length && (matching || list.data.items.every((n) => selected.includes(n.id)));
  const grouped = prefs.data ? PREF_GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => k in prefs.data!) })).filter((g) => g.keys.length) : [];
  const ungrouped = prefs.data ? Object.keys(prefs.data).filter((k) => !PREF_GROUPS.some((g) => g.keys.includes(k))) : [];
  const columns: Column<Notification>[] = [
    { key: 'notification', header: 'Notification', mobile: 'title', fill: true, hideable: false, value: (n) => n.body ? `${n.title} — ${n.body}` : n.title, cell: (n) => { const Icon = ICON[n.severity]; const unread = !n.read_at; return (
      <span className="flex min-w-0 items-start gap-3 [overflow-wrap:anywhere]">
        <span className={clsx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', TONE[n.severity])}><Icon className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2"><span className={clsx('text-sm text-ink', unread ? 'font-semibold' : 'font-medium')}>{n.title}</span>
            {unread && <span className="h-2 w-2 rounded-full bg-brand-600 dark:bg-brand-300" aria-label="Unread" />}</span>
          {n.body && <span className={clsx('block mt-0.5 text-[13px] whitespace-normal', unread ? 'text-ink/80' : 'text-muted')}>{n.body}</span>}
        </span>
      </span>); } },
    { key: 'type', header: 'Type', type: 'badge', mobile: 'meta', value: (n) => PREF_LABELS[n.type] ?? n.type, cell: (n) => <span className="text-[12.5px] text-muted whitespace-nowrap">{PREF_LABELS[n.type] ?? n.type}</span> },
    { key: 'received', header: 'Received', type: 'date', align: 'right', mobile: 'meta', value: (n) => n.created_at, cell: (n) => <span className="text-[12px] text-muted whitespace-nowrap">{relative(n.created_at)}</span> },
  ];

  return (
    <>
      <PageHeader title="Notifications" subtitle="Synchronisation results, authentication requests, balance alerts and reconciliation issues."
        actions={tab !== 'prefs' && <Button variant="outline" icon={<CheckCheck className="h-4 w-4" />} loading={readAll.isPending}
          disabled={!list.data?.unread} onClick={() => readAll.mutate(undefined)}>Mark all as read</Button>} />
      <Tabs className="mb-5" value={tab} onChange={(t) => { setTab(t); setPage(1); clearSelection(); }} tabs={[
        { value: 'all', label: 'All' }, { value: 'unread', label: 'Unread', count: list.data?.unread }, { value: 'read', label: 'Read' }, { value: 'prefs', label: 'Preferences' }]} />
      {tab === 'prefs' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {!prefs.data && <Card><TableSkeleton rows={5} cols={2} /></Card>}
          {[...grouped, ...(ungrouped.length ? [{ title: 'Other events', subtitle: 'Additional in-app notifications.', keys: ungrouped }] : [])].map((g) => (
            <Card key={g.title}>
              <CardHeader title={g.title} subtitle={g.subtitle} />
              <ul className="divide-y divide-line">
                {g.keys.map((k) => (
                  <li key={k} className="flex items-center justify-between gap-4 py-3">
                    <span className="text-sm text-ink">{PREF_LABELS[k] ?? k}</span>
                    <Toggle size="sm" label={PREF_LABELS[k] ?? k} checked={!!prefs.data?.[k]} onChange={(nv) => savePrefs.mutate({ [k]: nv })} />
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      ) : (
        <Card padded={false}>
          <TableToolbar search={search} onSearch={(v) => { setSearch(v); setPage(1); clearSelection(); }} searchPlaceholder="Search notifications"
            filters={<Select aria-label="Notification type" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); clearSelection(); }} className="w-auto min-w-[170px]">
              <option value="">All types</option>{Object.entries(PREF_LABELS).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</Select>}
            summary={list.data ? `${list.data.total} notification(s)` : undefined}
            actions={<>
              <label className="flex items-center gap-2 text-[13px] text-muted"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" aria-label="Select current notification page" checked={pageSelected} onChange={(e) => { setMatching(false); setSelected(e.target.checked ? list.data?.items.map((n) => n.id) ?? [] : []); }} />Select page</label>
              <Button variant="outline" size="sm" icon={<Download className="h-3.5 w-3.5" />} disabled={!list.data?.items.length} aria-label="Export CSV"
                onClick={() => downloadCsv('notifications', columns.map(colName), (list.data?.items ?? []).map((n) => columns.map((c) => columnValue(c, n))))}>Export</Button>
            </>}
            advanced={<div className="grid gap-3 sm:grid-cols-2 lg:max-w-md">
              <label className="text-[12.5px] text-muted">From<Input aria-label="Notifications from date" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); clearSelection(); }} className="mt-1" /></label>
              <label className="text-[12.5px] text-muted">To<Input aria-label="Notifications to date" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); clearSelection(); }} className="mt-1" /></label>
            </div>} />
          <DataTable rows={list.data?.items} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} rowKey={(n) => n.id} columns={columns} ariaLabel="Notifications"
            selectable selected={new Set(matching ? list.data?.items.map((n) => n.id) ?? [] : selected)} onSelect={(next) => { setMatching(false); setSelected([...next]); }}
            onRowClick={(n) => { if (!n.read_at) read.mutate(n.id); if (n.link) navigate(n.link); }}
            rowClassName={(n) => clsx(!n.read_at && 'bg-brand-50/30 dark:bg-brand-900/10')}
            rowActions={(n) => [{ label: `Delete ${n.title}`, icon: <Trash2 />, destructive: true, onClick: () => { setMatching(false); setSelected([n.id]); setDeleting(true); } }]}
            bulkActions={() => <>
              {matching ? <span className="text-muted">All {list.data?.total ?? 0} matching selected</span>
                : <Button size="xs" variant="ghost" onClick={() => setMatching(true)}>Select all matching ({list.data?.total ?? 0})</Button>}
              <Button size="sm" variant="outline" icon={<CheckCheck className="h-3.5 w-3.5" />} loading={bulk.isPending} onClick={() => bulk.mutate('read')}>Mark selected as read</Button>
              <Button size="sm" variant="outline" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setDeleting(true)}>Delete selected</Button>
            </>}
            empty={<EmptyState icon={<Bell className="h-6 w-6" />} title={tab === 'unread' ? 'You are all caught up' : 'No notifications yet'} body={search || kind || from || to ? 'Try clearing the search or filters.' : undefined} />} />
          {list.data && <Pagination page={page} pages={list.data.pages} total={list.data.total} pageSize={30} onPage={setPage} />}
        </Card>
      )}
      <ConfirmDialog open={deleting} onClose={() => setDeleting(false)} onConfirm={() => bulk.mutate('delete')} loading={bulk.isPending} destructive title="Delete selected notifications?" confirmLabel="Delete notifications" body={`Delete ${matching ? list.data?.total ?? 0 : selected.length} selected notifications from your inbox? Financial audit records are retained.`} />
    </>
  );
}
