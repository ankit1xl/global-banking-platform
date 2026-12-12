/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Download, Eye, FileText, History, Pencil, Plus, Power, Scale, Settings2, Target, Upload, Wallet } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, DemoBadge, Field, IconButton, Initials, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { DataTable, Pagination, TableToolbar, colName, columnValue, downloadCsv, type Column } from '@/components/ui/DataTable';
import { ActionMenu } from '@/components/ui/Menu';
import { MetricCard, Notice, PageHeader } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/States';
import { Money } from '@/components/Money';
import { AddAccountModal } from '@/features/accounts/AddAccountModal';
import { AutomationActions, AutomationStatusBadge, useAutomationMenuItems } from '@/features/accounts/AutomationControls';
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

function AccountRowActions({ account: a, onConnect, onEdit, onDisable }: { account: Account; onConnect: () => void; onEdit: () => void; onDisable: () => void }) {
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const automation = useAutomationMenuItems(a);
  return (
    <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      <AutomationActions account={a} onConnect={onConnect} size="sm" mode="primary" />
      <ActionMenu label={`Manage ${a.nickname}`} items={[
        { label: 'View account', icon: <Eye />, onClick: () => navigate(`/accounts/${a.id}`) },
        ...(can('accounts:write') ? [
          { label: 'Edit', icon: <Pencil />, onClick: onEdit },
          { label: 'Configure automation', icon: <Settings2 />, onClick: () => navigate(`/automation?tab=schedules&account_id=${a.id}`) },
        ] : []),
        ...automation.map((item, i) => i === 0 ? { ...item, separator: true } : item),
        { label: 'Sync history', icon: <History />, separator: true, onClick: () => navigate(`/accounts/${a.id}#history`) },
        { label: 'Transactions', icon: <ArrowLeftRight />, onClick: () => navigate(`/transactions?account_id=${a.id}`) },
        { label: 'Statements', icon: <FileText />, onClick: () => navigate(`/statements?account_id=${a.id}`) },
        { label: 'Balances', icon: <Scale />, onClick: () => navigate(`/balances?account_id=${a.id}`) },
        ...(can('accounts:write') ? [{ label: 'Disable account', icon: <Power />, destructive: true, separator: true, onClick: onDisable }] : []),
      ]} />
    </div>
  );
}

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
  const [accountType,setAccountType]=useState('');
  const [addedFrom,setAddedFrom]=useState('');
  const [addedTo,setAddedTo]=useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [q, setQ] = useState('');
  const [health, setHealth] = useState('');
  const [connectionStatus, setConnectionStatus] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(['country', 'method', 'auto', 'next']));
  const [upload, setUpload] = useState(false);
  const [connect, setConnect] = useState<Account | null>(null);
  const [monitoring, setMonitoring] = useState<Account | null>(null);
  const navigate = useNavigate();
  const can = useAuth((s) => s.can);
  const dq = useDebounce(q);
  const list = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list(),
    refetchInterval: 15_000 });
  const all = list.data ?? [];
  const filtered = all.filter((a) => (!dq || `${a.nickname} ${a.institution.name} ${a.account_number_masked}`.toLowerCase().includes(dq.toLowerCase())) && (!connectionStatus || (a.connection?.status ?? 'disconnected') === connectionStatus) && (!health || a.connection_health === health) && (!country || a.country_code === country) && (!currency || a.currency === currency) && (!bank || a.institution.id === bank) && (!accountType || a.account_type===accountType) && (!addedFrom || a.created_at.slice(0,10)>=addedFrom) && (!addedTo || a.created_at.slice(0,10)<=addedTo))
    .sort((a, b) => sort === 'balance_high' ? Number(primaryBalance(b)?.amount ?? -Infinity)-Number(primaryBalance(a)?.amount ?? -Infinity) : sort === 'balance_low' ? Number(primaryBalance(a)?.amount ?? Infinity)-Number(primaryBalance(b)?.amount ?? Infinity) : sort === 'newest' ? b.created_at.localeCompare(a.created_at) : sort === 'oldest' ? a.created_at.localeCompare(b.created_at) : sort === 'bank' ? a.institution.name.localeCompare(b.institution.name) : sort === 'sync' ? (b.last_successful_sync_at ?? '').localeCompare(a.last_successful_sync_at ?? '') : a.nickname.localeCompare(b.nickname));
  const totals = all.reduce<Record<string, number>>((out, a) => { const b = primaryBalance(a); if (b) out[b.currency] = (out[b.currency] ?? 0) + Number(b.amount); return out; }, {});
  const needsAction = (list.data ?? []).filter((a) => a.automation?.action_required && a.automation.action_required !== 'enable');
  const filtersActive = !!(dq || health || connectionStatus || country || currency || bank || accountType || addedFrom || addedTo);
  const clearFilters = () => { setCountry(''); setCurrency(''); setBank(''); setHealth(''); setConnectionStatus(''); setQ(''); setAccountType(''); setAddedFrom(''); setAddedTo(''); setSort('name'); setPage(1); };
  const stop = (e: MouseEvent) => e.stopPropagation();

  const cols: Column<Account>[] = [
    { key: 'name', header: 'Bank / Account', type: 'text', mobile: 'title', hideable: false, pin: 'left', fill: true, value: (a) => `${a.nickname} ${a.institution.name} ${a.account_number_masked}`, cell: (a) => (
      <div className="flex items-center gap-3 min-w-0">
        <Initials name={a.institution.name} />
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0"><span className="font-medium text-ink truncate">{a.nickname}</span><DemoBadge show={a.is_demo} />
            {a.connection?.environment === 'sandbox' && <StatusBadge status="sandbox" />}</div>
          <div className="text-[12px] text-muted truncate">{a.institution.name} · {a.account_number_masked} · {a.account_type.replace('_', ' ')}</div>
        </div>
      </div>) },
    { key: 'balance', header: 'Last known balance', type: 'money', align: 'right', mobile: 'meta', value: (a) => primaryBalance(a)?.amount ?? '', cell: (a) => {
      const b = primaryBalance(a);
      return b ? <div className="leading-tight"><Money value={b.amount} currency={b.currency} className="font-medium" />
        <div className="text-[11px] text-muted">{BALANCE_LABELS[b.balance_type]} · {relative(b.as_of)}</div></div>
        : <span className="text-muted text-[13px]">No balance yet</span>;
    } },
    { key: 'target', header: 'Balance target', type: 'money', value: (a) => a.low_balance_threshold ?? '', cell: (a) => (
      <div onClick={stop} className="flex items-center gap-2">
        {a.low_balance_threshold != null
          ? <Money value={a.low_balance_threshold} currency={a.currency} className="text-[13px]" />
          : <span className="text-[13px] text-muted">Not set</span>}
        <IconButton size="icon-sm" variant="ghost" label={can('accounts:write') ? 'Set balance target' : 'View balance target'} icon={<Target className="h-3.5 w-3.5" />} onClick={() => setMonitoring(a)} />
      </div>) },
    { key: 'country', header: 'Country · currency', type: 'text', filterable: true, value: (a) => `${a.country_code} · ${a.currency}`, cell: (a) => <span className="text-[13px]">{a.country_code} · {a.currency}</span> },
    { key: 'method', header: 'Connection method', type: 'text', filterable: true, value: (a) => METHOD_LABELS[a.connection?.connection_method ?? ''] ?? a.connection?.provider_name ?? '—', cell: (a) => <div className="leading-tight">
      <div className="text-[13px] text-ink">{METHOD_LABELS[a.connection?.connection_method ?? ''] ?? a.connection?.provider_name ?? '—'}</div>
      {a.connection?.provider_name && <div className="text-[11px] text-muted">{a.connection.provider_name}</div>}</div> },
    { key: 'health', header: 'Connection health', type: 'status', filterable: true, value: (a) => a.connection_health ?? '', cell: (a) => <StatusBadge status={a.connection_health} /> },
    { key: 'auto', header: 'Automation', type: 'status', value: (a) => a.automation?.status ?? '', cell: (a) => <div className="flex items-center gap-2"><AutomationStatusBadge view={a.automation} />
      {a.automation?.reason && <span className="max-w-[220px] truncate text-[11.5px] text-muted" title={a.automation.reason}>{a.automation.reason}</span>}</div> },
    { key: 'sync', header: 'Last sync', type: 'date', value: (a) => a.last_successful_sync_at ?? '', cell: (a) => <span className="text-[13px]">{a.last_successful_sync_at ? relative(a.last_successful_sync_at) : 'Never'}</span> },
    { key: 'next', header: 'Next sync', type: 'date', value: (a) => a.automation?.next_sync_at ?? '', cell: (a) => <span className="text-[13px]">{a.automation?.next_sync_at ? relative(a.automation.next_sync_at) : '—'}</span> },
    { key: 'actions', header: <span className="sr-only">Actions</span>, label: 'Actions', type: 'actions', align: 'right', hideable: false, cell: (a) => (
      <AccountRowActions account={a} onConnect={() => setConnect(a)} onEdit={() => setEditing(a)} onDisable={() => setDeleting(a)} />) },
  ];

  return (
    <>
      <PageHeader title="Accounts" subtitle="Each account's connection method, verified health and automation status at a glance. Full account numbers are never displayed."
        actions={<>
          {can('statements:write') && <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => setUpload(true)}>Upload statement (fallback)</Button>}
          {can('accounts:write') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setParams({ add: '1' })}>Add account</Button>}
        </>} />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        <MetricCard label="Bank accounts" value={all.length} loading={list.isLoading} icon={<Wallet />} />
        <MetricCard label="Connected" tone="olive" loading={list.isLoading} value={all.filter((a) => a.connection?.status === 'active' && a.connection.connection_method !== 'manual_statement_import').length} />
        <MetricCard label="Authentication required" tone="amber" loading={list.isLoading} value={all.filter((a) => ['requires_auth', 'consent_expired'].includes(a.connection?.status ?? '')).length} />
        <MetricCard label="Sync errors" tone="red" loading={list.isLoading} value={all.filter((a) => a.connection_health === 'failing' || a.connection?.status === 'error').length} />
      </div>
      <Card className="mb-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div><p className="text-[13.5px] font-semibold text-ink">Latest verified balances by currency</p>
            <p className="text-[12.5px] text-muted mt-0.5">{new Set(all.map((a) => a.currency)).size} account currencies. Source dates may differ. Statement closing values are historical, not live balances.</p></div>
          <div className="flex flex-wrap gap-x-6 gap-y-2">{Object.entries(totals).map(([ccy, amount]) => <div key={ccy}><p className="text-[11px] uppercase tracking-wide text-muted">{ccy}</p><Money value={String(amount)} currency={ccy} className="text-[17px] font-semibold text-ink" /></div>)}
            {!Object.keys(totals).length && <span className="text-muted text-sm">No verified balances available</span>}</div>
        </div>
      </Card>
      {needsAction.length > 0 && (
        <div className="mb-4"><Notice tone="warning" title={`${needsAction.length} account(s) need your action before they can sync automatically`}>
          {needsAction.slice(0, 3).map((a) => `${a.nickname}: ${a.automation?.reason}`).join(' · ')}
        </Notice></div>
      )}
      <Card padded={false}>
        <TableToolbar columns={cols} hiddenColumns={hidden} onHiddenColumns={setHidden}
          search={q} onSearch={(v) => { setQ(v); setPage(1); }} searchPlaceholder="Search accounts"
          summary={list.data ? `${filtered.length} of ${all.length} accounts` : undefined}
          filterCount={[country, currency, bank, accountType, addedFrom, addedTo].filter(Boolean).length} onClearFilters={clearFilters}
          actions={<Button variant="outline" size="sm" icon={<Download className="h-3.5 w-3.5" />} disabled={!filtered.length} aria-label="Export CSV"
            onClick={() => { const exportable = cols.filter((c) => c.type !== 'actions' && !hidden.has(c.key)); downloadCsv('accounts', exportable.map(colName), filtered.map((a) => exportable.map((c) => columnValue(c, a)))); }}>Export</Button>}
          filters={<>
            <Select aria-label="Filter by health" value={health} onChange={(e) => { setHealth(e.target.value); setPage(1); }} className="w-auto sm:w-48">
              <option value="">All health states</option><option value="healthy">Healthy</option><option value="degraded">Degraded</option>
              <option value="failing">Failing</option><option value="unknown">Not verified yet</option>
              <option value="not_applicable">No live connection (manual)</option>
            </Select>
            <Select aria-label="Filter by connection status" value={connectionStatus} onChange={(e)=>{setConnectionStatus(e.target.value);setPage(1);}} className="w-auto sm:w-56"><option value="">All connection statuses</option>{[...new Set(all.map((a)=>a.connection?.status ?? 'disconnected'))].map((s)=><option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}</Select>
            <Select aria-label="Sort accounts" value={sort} onChange={(e) => setSort(e.target.value)} className="w-auto sm:w-44"><option value="name">Account name</option><option value="bank">Bank name</option><option value="sync">Latest sync</option><option value="newest">Newest added</option><option value="oldest">Oldest added</option><option value="balance_high">Balance: high to low</option><option value="balance_low">Balance: low to high</option></Select>
          </>}
          advanced={<div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bank"><Select aria-label="Account bank filter" value={bank} onChange={(e) => { setBank(e.target.value); setPage(1); }}><option value="">All banks</option>{[...new Map(all.map((a) => [a.institution.id, a.institution])).values()].map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
            <Field label="Country"><Select aria-label="Account country filter" value={country} onChange={(e) => { setCountry(e.target.value); setPage(1); }}><option value="">All countries</option>{[...new Set(all.map((a) => a.country_code))].map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Currency" hint="Select one currency before comparing balances across accounts."><Select aria-label="Account currency filter" value={currency} onChange={(e) => { setCurrency(e.target.value); setPage(1); }}><option value="">All currencies</option>{[...new Set(all.map((a) => a.currency))].map((c) => <option key={c}>{c}</option>)}</Select></Field>
            <Field label="Account type"><Select value={accountType} onChange={e=>{setAccountType(e.target.value);setPage(1);}}><option value="">All account types</option>{[...new Set(all.map(a=>a.account_type))].map(t=><option key={t} value={t}>{t.replaceAll('_',' ')}</option>)}</Select></Field>
            <Field label="Added from date" hint="When the account was added to this app."><Input type="date" value={addedFrom} onChange={e=>{setAddedFrom(e.target.value);setPage(1);}} /></Field>
            <Field label="Added to date"><Input type="date" min={addedFrom} value={addedTo} onChange={e=>{setAddedTo(e.target.value);setPage(1);}} /></Field>
            <div className="flex items-end"><Button variant="outline" onClick={clearFilters}>Clear filters</Button></div>
          </div>} />
        <DataTable columns={cols} hiddenColumns={hidden} rows={list.data ? filtered.slice((page-1)*size, page*size) : undefined} rowKey={(a) => a.id} loading={list.isLoading} error={list.error}
          onRetry={() => list.refetch()} onRowClick={(a) => navigate(`/accounts/${a.id}`)} ariaLabel="Accounts"
          empty={<EmptyState icon={<Wallet className="h-6 w-6" />} title={filtersActive ? 'No matching accounts' : 'No bank accounts yet'}
            body={filtersActive ? 'Try a different search or clear the filters.' : 'Add an account, authorise its connection once and let automation collect balances and transactions.'}
            action={filtersActive ? <Button variant="outline" onClick={clearFilters}>Clear filters</Button> : can('accounts:write') && <Button icon={<Plus className="h-4 w-4" />} onClick={() => setParams({ add: '1' })}>Add account</Button>} />} />
        <Pagination page={page} pages={Math.ceil(filtered.length/size)} total={filtered.length} pageSize={size} onPage={setPage} onPageSize={(n) => { setSize(n); setPage(1); }} />
      </Card>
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
