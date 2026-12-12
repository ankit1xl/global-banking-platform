/* featureos:table-standard-format1@1.8.2 */
import { request } from '@/services/http';
import { useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { useState } from 'react';
import { Badge, Card, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { MailActivity } from '@/features/accounts/MailActivity';
import { TableExport, useTableSelection } from '@/components/ui/TableExport';
import { DataTable, Pagination, TableToolbar, type Column } from '@/components/ui/DataTable';
import { Drawer } from '@/components/ui/Drawer';
import { KeyValue, Notice, PageHeader } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/States';
import { useDebounce } from '@/hooks/useDebounce';
import { auditApi } from '@/services/api';
import type { AuditEntry } from '@/types/api';
import { dateTime } from '@/utils/format';

const MODULES = ['bank_account','statement','transaction','automation_job','user','organization','platform'];

export default function AuditLogs() {
  const actors = useQuery({ queryKey: ['audit-actors'], queryFn: () => request<{id:string;name:string}[]>('/audit-logs/actors') });
  const [page, setPage] = useState(1);
  const [archived,setArchived]=useState(false);
  const [search,setSearch]=useState('');
  const [actor,setActor]=useState('');
  const [module,setModule]=useState('');
  const [action, setAction] = useState('');
  const [outcome, setOutcome] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const da = useDebounce(action);
  const list = useQuery({ queryKey: ['audit', page, da, outcome, from, to,archived, search, actor, module],
    queryFn: () => auditApi.list({ page, page_size: 50, action: da, outcome, search, actor_user_id: actor || undefined, entity_type: module || undefined, date_from: from, date_to: to,archived }) });

  const exportFilters={action:da,outcome,search,actor_user_id:actor||undefined,entity_type:module||undefined,date_from:from,date_to:to,archived};
  const selection=useTableSelection(JSON.stringify(exportFilters),list.data?.items);
  const reset = () => setPage(1);
  const columns: Column<AuditEntry>[] = [
    { key: 'ts', header: 'Time', type: 'date', hideable: false, value: (a) => a.ts, cell: (a) => <span className="text-[13px] whitespace-nowrap">{dateTime(a.ts)}</span> },
    { key: 'action', header: 'Action', mobile: 'title', value: (a) => a.action, cell: (a) => <span className="font-mono text-[12.5px] text-ink">{a.action}</span> },
    { key: 'actor', header: 'Actor', value: (a) => a.actor_label ?? (a.actor_type === 'user' ? a.actor_user_id?.slice(0, 8) : a.actor_type) ?? '', cell: (a) => <span className="text-[13px]">{a.actor_label ?? (a.actor_type === 'user' ? a.actor_user_id?.slice(0, 8) : a.actor_type)}</span> },
    { key: 'entity', header: 'Entity', type: 'badge', value: (a) => a.entity_type?.replaceAll('_', ' ') ?? '', cell: (a) => a.entity_type ? <Badge>{a.entity_type.replaceAll('_', ' ')}</Badge> : <span className="text-muted">—</span> },
    { key: 'outcome', header: 'Outcome', type: 'status', mobile: 'meta', hideable: false, value: (a) => a.outcome, cell: (a) => <StatusBadge status={a.outcome} /> },
    { key: 'ip', header: 'IP', value: (a) => a.ip_address ?? '', cell: (a) => <span className="font-mono text-[12px] text-muted">{a.ip_address ?? '—'}</span> },
  ];
  return (
    <>
      <PageHeader title="Audit logs" subtitle="An append-only record of every sign-in, configuration change, automation action and manual decision." />
      <Notice tone="info" className="mb-4">Audit entries are immutable — the database rejects any update or deletion. Secrets, passcodes and full account numbers are redacted before storage.</Notice>
      <MailActivity />
      <Card className="mt-4" padded={false}>
        <TableToolbar columns={columns} hiddenColumns={hidden} onHiddenColumns={setHidden} search={search} onSearch={(v)=>{setSearch(v);reset();}} searchPlaceholder="Search audit entries"
          summary={list.data ? `${list.data.total.toLocaleString('en-GB')} entries` : undefined}
          filters={<>
            <Select aria-label="Outcome" value={outcome} onChange={(e) => { setOutcome(e.target.value); reset(); }} className="w-auto min-w-[140px]">
              <option value="">All outcomes</option><option value="success">Success</option><option value="failure">Failure</option></Select>
            <Select aria-label="Audit module" value={module} onChange={(e)=>{setModule(e.target.value);reset();}} className="w-auto min-w-[150px]"><option value="">All modules</option>{MODULES.map((m)=><option key={m} value={m}>{m.replaceAll('_',' ')}</option>)}</Select>
          </>}
          advanced={<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-[12.5px] text-muted">Action prefix<Input aria-label="Action" placeholder="e.g. auth." className="mt-1" value={action} onChange={(e) => { setAction(e.target.value); reset(); }} /></label>
            <label className="text-[12.5px] text-muted">User<Select aria-label="Audit user" className="mt-1" value={actor} onChange={(e)=>{setActor(e.target.value);reset();}}><option value="">All users</option>{actors.data?.map((a)=><option key={a.id+a.name} value={a.id}>{a.name}</option>)}</Select></label>
            <label className="text-[12.5px] text-muted">From<Input aria-label="From date" type="date" className="mt-1" value={from} onChange={(e) => { setFrom(e.target.value); reset(); }} /></label>
            <label className="text-[12.5px] text-muted">To<Input aria-label="To date" type="date" className="mt-1" value={to} onChange={(e) => { setTo(e.target.value); reset(); }} /></label>
          </div>} />
        <TableExport archived={archived} onArchiveViewChange={v=>{setArchived(v);setPage(1);}} onChanged={()=>setPage(1)} resource="audit" filters={exportFilters} total={list.data?.total ?? 0} selection={selection} />
        <DataTable selectable selected={selection.tableSelected} onSelect={selection.onSelect} rows={list.data?.items} rowKey={(a) => a.id} loading={list.isLoading} error={list.error} onRowClick={setOpen}
          hiddenColumns={hidden} density="compact" rowClassName={(a) => a.id === open?.id ? 'bg-brand-50/70 dark:bg-brand-900/20' : undefined}
          ariaLabel="Audit entries" rowActions={(a) => [{ label: 'View details', icon: <ScrollText />, hint: 'Before, after and metadata', onClick: () => setOpen(a) }]}
          empty={<EmptyState icon={<ScrollText className="h-6 w-6" />} title="No audit entries match" body="Adjust the filters or widen the date range." />} columns={columns} />
        {list.data && <Pagination page={page} pages={list.data.pages} total={list.data.total} pageSize={50} onPage={setPage} />}
      </Card>
      <Drawer open={!!open} onClose={() => setOpen(null)} size="lg" title={<span className="font-mono text-[15px]">{open?.action ?? ''}</span>} description={open ? dateTime(open.ts) : undefined}>
        {open && <div className="space-y-5">
          <div className="rounded-lg border border-line bg-surface-2/50 p-4"><KeyValue items={[{ label: 'Actor', value: open.actor_label ?? open.actor_type }, { label: 'Outcome', value: <StatusBadge status={open.outcome} /> },
            { label: 'Entity', value: <span className="break-all">{`${open.entity_type ?? '—'} ${open.entity_id ?? ''}`}</span> }, { label: 'IP address', value: <span className="font-mono text-[13px]">{open.ip_address ?? '—'}</span> }]} /></div>
          {(['before', 'after', 'meta'] as const).map((k) => open[k] && Object.keys(open[k]!).length > 0 && (
            <section key={k}><p className="eyebrow mb-2">{k}</p><pre className="rounded-lg border border-line bg-surface-2/60 p-3 text-[12px] font-mono overflow-x-auto leading-relaxed">{JSON.stringify(open[k], null, 2)}</pre></section>))}
        </div>}
      </Drawer>
    </>
  );
}
