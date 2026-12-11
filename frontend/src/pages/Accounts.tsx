import { useQuery } from '@tanstack/react-query';
import { History, Plus, Search, Upload, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, DemoBadge, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/DataTable';
import { Notice, PageHeader, StatCard } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/States';
import { Money } from '@/components/Money';
import { AddAccountModal } from '@/features/accounts/AddAccountModal';
import { AutomationActions, AutomationStatusBadge } from '@/features/accounts/AutomationControls';
import { ConnectionSetupModal } from '@/features/accounts/ConnectionSetupModal';
import { MonitoringControls } from '@/features/accounts/MonitoringControls';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { EditAccountModal } from '@/features/accounts/EditAccountModal';
import { useAction } from '@/hooks/useMutationToast';
import { UploadStatementModal } from '@/features/statements/UploadStatementModal';
import { useDebounce } from '@/hooks/useDebounce';
import { accountsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import type { Account } from '@/types/api';
import { relative } from '@/utils/format';
import { BALANCE_LABELS, METHOD_LABELS } from '@/utils/status';

function primaryBalance(a: Account) {
  return Object.values(a.balances ?? {}).filter((b) => b && ['available','current','ledger','reported','statement_closing'].includes(b.balance_type) && b.currency === a.currency && ['provider_reported','statement_derived','bank_page_observed'].includes(b.verification_status ?? ''))
    .sort((a,b) => new Date(b!.as_of).getTime()-new Date(a!.as_of).getTime())[0] ?? null;
}

export default function Accounts() {
  const [editing, setEditing] = useState<Account | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const remove = useAction(() => accountsApi.remove(deleting!.id), { success: 'Account archived; history retained', invalidate: [['accounts']], onSuccess: () => setDeleting(null) });
  const [params, setParams] = useSearchParams();
  const [country, setCountry] = useState('');
  const [currency, setCurrency] = useState('');
  const [bank, setBank] = useState('');
  const [sort, setSort] = useState('name');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [q, setQ] = useState('');
  const [health, setHealth] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('');
  const [upload, setUpload] = useState(false);
  const [connect, setConnect] = useState<Account | null>(null);
  const [monitoring, setMonitoring] = useState<Account | null>(null);
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const dq = useDebounce(q);
  const list = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(),
    refetchInterval: 15_000 });
  const all = list.data ?? [];
  const filtered = all.filter((a) => (!dq || `${a.nickname} ${a.institution.name} ${a.account_number_masked}`.toLowerCase().includes(dq.toLowerCase())) && (!connectionStatus || (a.connection?.status ?? 'disconnected') === connectionStatus) && (!health || a.connection_health === health) && (!country || a.country_code === country) && (!currency || a.currency === currency) && (!bank || a.institution.id === bank))
    .sort((a, b) => sort === 'bank' ? a.institution.name.localeCompare(b.institution.name) : sort === 'sync' ? (b.last_successful_sync_at ?? '').localeCompare(a.last_successful_sync_at ?? '') : a.nickname.localeCompare(b.nickname));
  const totals = all.reduce<Record<string, number>>((out, a) => { const b = primaryBalance(a); if (b) out[b.currency] = (out[b.currency] ?? 0) + Number(b.amount); return out; }, {});
  const needsAction = (list.data ?? []).filter((a) => a.automation?.action_required && a.automation.action_required !== 'enable');

  const cols: Column<Account>[] = [
    { key: 'name', header: 'Bank / Account', mobile: 'title', cell: (a) => (
      <div className="min-w-0"><p className="text-[15px] font-semibold text-ink">{a.institution.name}</p>
        <div className="flex items-center gap-2"><span className="font-medium text-ink truncate">{a.nickname}</span><DemoBadge show={a.is_demo} />
          {a.connection?.environment === 'sandbox' && <StatusBadge status="sandbox" />}</div>
        <div className="text-[12px] text-muted truncate">{a.institution.name} · {a.account_number_masked} · {a.account_type.replace('_', ' ')}</div>
      </div>) },
    { key: 'balance', header: 'Last known balance', align: 'right', mobile: 'meta', cell: (a) => {
      const b = primaryBalance(a);
      return b ? <div><Money value={b.amount} currency={b.currency} className="font-medium" />
        <div className="text-[11px] text-muted">{BALANCE_LABELS[b.balance_type]} · {relative(b.as_of)}</div></div>
        : <span className="text-muted text-[13px]">No balance yet</span>;
    } },
    { key: 'target', header: 'Balance target', mobile: 'meta', cell: (a) => (
      <div onClick={(e) => e.stopPropagation()}>
        {a.low_balance_threshold != null
          ? <Money value={a.low_balance_threshold} currency={a.currency} />
          : <span className="text-sm text-muted">Not set</span>}
        <div className="mt-1"><Button size="sm" variant="outline" onClick={() => setMonitoring(a)}>
          {can('accounts:write') ? 'Set balance target' : 'View balance target'}
        </Button></div>
      </div>) },
    { key: 'country', header: 'Country · currency', cell: (a) => <span className="text-[13px]">{a.country_code} · {a.currency}</span> },
    { key: 'method', header: 'Connection method', cell: (a) => <div className="flex flex-col gap-1 items-start">
      <span className="text-[13px] text-ink">{METHOD_LABELS[a.connection?.connection_method ?? ''] ?? a.connection?.provider_name ?? '—'}</span>
      <span className="text-[11px] text-muted">{a.connection?.provider_name}</span></div> },
    { key: 'health', header: 'Connection health', cell: (a) => <StatusBadge status={a.connection_health} /> },
    { key: 'auto', header: 'Automation', cell: (a) => <div className="max-w-[220px]"><AutomationStatusBadge view={a.automation} />
      {a.automation?.reason && <div className="mt-0.5 text-[11px] text-muted line-clamp-2">{a.automation.reason}</div>}</div> },
    { key: 'sync', header: 'Last sync', cell: (a) => <span className="text-[13px]">{a.last_successful_sync_at ? relative(a.last_successful_sync_at) : 'Never'}</span> },
    { key: 'next', header: 'Next sync', cell: (a) => <span className="text-[13px]">{a.automation?.next_sync_at ? relative(a.automation.next_sync_at) : '—'}</span> },
    { key: 'actions', header: '', align: 'right', cell: (a) => (
      <details className="account-row-actions" onClick={(e)=>e.stopPropagation()}><summary className="cursor-pointer rounded-lg border border-line bg-surface px-3 py-2 text-sm font-medium">Manage account</summary><div className="mt-3 flex flex-wrap justify-end gap-2">
        <AutomationActions account={a} onConnect={() => setConnect(a)} />
        <Button size="sm" variant="outline" onClick={() => navigate(`/accounts/${a.id}`)}>View</Button>
        {can('accounts:write') && <><Button size="sm" variant="outline" onClick={() => setEditing(a)}>Edit</Button>
          <Button size="sm" variant="outline" onClick={() => navigate(`/automation?tab=schedules&account_id=${a.id}`)}>Configure automation</Button>
          <Button size="sm" variant="outline" onClick={() => setDeleting(a)}>Disable account</Button></>}
        <Button size="sm" variant="ghost" icon={<History className="h-3.5 w-3.5" />} onClick={() => navigate(`/accounts/${a.id}#history`)}>History</Button><Button size="sm" variant="ghost" onClick={()=>navigate(`/transactions?account_id=${a.id}`)}>Transactions</Button><Button size="sm" variant="ghost" onClick={()=>navigate(`/statements?account_id=${a.id}`)}>Statements</Button><Button size="sm" variant="ghost" onClick={()=>navigate(`/balances?account_id=${a.id}`)}>Balances</Button>
      </div></details>) },
  ];

  return (
    <>
      <PageHeader eyebrow="Banking" title="Bank accounts" subtitle="Each account's connection method, verified health and automation status at a glance. Full account numbers are never displayed."
        actions={<>
          {can('statements:write') && <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => setUpload(true)}>Upload statement (fallback)</Button>}
          {can('accounts:write') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setParams({ add: '1' })}>Add account</Button>}
        </>} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        <StatCard label="Bank accounts" value={all.length} />
        <StatCard label="Connected" value={all.filter((a) => a.connection?.status === 'active' && a.connection.connection_method !== 'manual_statement_import').length} />
        <StatCard label="Authentication required" value={all.filter((a) => ['requires_auth', 'consent_expired'].includes(a.connection?.status ?? '')).length} />
        <StatCard label="Sync errors" value={all.filter((a) => a.connection_health === 'failing' || a.connection?.status === 'error').length} />
      </div>
      <Card className="mb-4 bg-gradient-to-r from-brand-50 to-surface"><p className="font-medium">Latest verified balances by currency</p><p className="text-xs text-muted mt-1">{new Set(all.map((a) => a.currency)).size} account currencies. Source dates may differ. Statement closing values are historical, not live balances.</p>
        <div className="flex flex-wrap gap-6 mt-3">{Object.entries(totals).map(([ccy, amount]) => <Money key={ccy} value={String(amount)} currency={ccy} />)}{!Object.keys(totals).length && <span className="text-muted text-sm">No verified balances available</span>}</div></Card>
      {needsAction.length > 0 && (
        <div className="mb-4"><Notice tone="warning" title={`${needsAction.length} account(s) need your action before they can sync automatically`}>
          {needsAction.slice(0, 3).map((a) => `${a.nickname}: ${a.automation?.reason}`).join(' · ')}
        </Notice></div>
      )}
      <Card padded={false}>
        <div className="flex flex-col sm:flex-row gap-3 p-4 border-b border-line">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" />
            <Input aria-label="Search accounts" placeholder="Search by name…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="pl-9" />
          </div>
          <Select aria-label="Filter by health" value={health} onChange={(e) => { setHealth(e.target.value); setPage(1); }} className="sm:w-56">
            <option value="">All health states</option><option value="healthy">Healthy</option><option value="degraded">Degraded</option>
            <option value="failing">Failing</option><option value="unknown">Not verified yet</option>
            <option value="not_applicable">No live connection (manual)</option>
          </Select>
          <Select aria-label="Filter by connection status" value={connectionStatus} onChange={(e)=>{setConnectionStatus(e.target.value);setPage(1);}} className="sm:w-56"><option value="">All connection statuses</option>{[...new Set(all.map((a)=>a.connection?.status ?? 'disconnected'))].map((s)=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</Select>
        </div>
        <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-3 p-4 border-b border-line">
          <Select aria-label="Account bank filter" value={bank} onChange={(e) => { setBank(e.target.value); setPage(1); }}><option value="">All banks</option>{[...new Map(all.map((a) => [a.institution.id, a.institution])).values()].map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select>
          <Select aria-label="Account country filter" value={country} onChange={(e) => { setCountry(e.target.value); setPage(1); }}><option value="">All countries</option>{[...new Set(all.map((a) => a.country_code))].map((c) => <option key={c}>{c}</option>)}</Select>
          <Select aria-label="Account currency filter" value={currency} onChange={(e) => { setCurrency(e.target.value); setPage(1); }}><option value="">All currencies</option>{[...new Set(all.map((a) => a.currency))].map((c) => <option key={c}>{c}</option>)}</Select>
          <Select aria-label="Sort accounts" value={sort} onChange={(e) => setSort(e.target.value)}><option value="name">Account name</option><option value="bank">Bank name</option><option value="sync">Latest sync</option></Select>
          <Select aria-label="Accounts per page" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(1); }}>{[10,20,50,100].map((n) => <option key={n} value={n}>{n} per page</option>)}</Select>
        </div>
        <DataTable columns={cols.filter(c=>['name','balance','target','health','sync','actions'].includes(c.key))} rows={list.data ? filtered.slice((page-1)*size, page*size) : undefined} rowKey={(a) => a.id} loading={list.isLoading} error={list.error}
          onRetry={() => list.refetch()} onRowClick={(a) => navigate(`/accounts/${a.id}`)}
          empty={<EmptyState icon={<Wallet className="h-6 w-6" />} title={dq || health ? 'No matching accounts' : 'No bank accounts yet'}
            body="Add an account, authorise its connection once and let automation collect balances and transactions."
            action={can('accounts:write') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setParams({ add: '1' })}>Add account</Button>} />} />
      </Card>
      <Pagination page={page} pages={Math.ceil(filtered.length/size)} total={filtered.length} pageSize={size} onPage={setPage} />
      <AddAccountModal initialCountry={params.get('country') ?? ''} initialInstitution={params.get('institution_id') ?? ''} open={params.get('add') === '1'} onClose={() => setParams({})}
        onCreated={(a) => navigate(`/accounts/${a.id}${a.automation?.action_required ? '?connect=1' : ''}`)} />
      <UploadStatementModal open={upload} onClose={() => setUpload(false)} />
      {editing && <EditAccountModal key={editing.id} account={editing} onClose={() => setEditing(null)} onDisable={()=>{setDeleting(editing);setEditing(null);}} />}
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => remove.mutate(undefined)} loading={remove.isPending} destructive title="Disable account?" confirmLabel="Disable account" body={`Archive ${deleting?.nickname ?? 'this account'} and disconnect it? Transaction and audit history are retained. Active jobs must be cancelled first.`} />
      {connect && <ConnectionSetupModal account={connect} open={!!connect} onClose={() => setConnect(null)} />}
      {monitoring && <Modal open onClose={() => setMonitoring(null)} title={`Balance target — ${monitoring.nickname}`} size="xl">
        <MonitoringControls account={list.data?.find((a) => a.id === monitoring.id) ?? monitoring} editable={can('accounts:write')} />
      </Modal>}
    </>
  );
}
