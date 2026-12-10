import { useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { Building2, Users, Wallet, FileText, RefreshCw, ArrowLeft, Plus } from 'lucide-react';
import { Button, Card, CardHeader, Field, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { PageHeader, StatCard, Tabs } from '@/components/ui/layout';
import { Modal } from '@/components/ui/Modal';
import { request, download } from '@/services/http';
import { useAuth } from '@/stores/auth';
import type { Page } from '@/types/api';
import { EvidenceImage } from '@/features/statements/EvidenceImage';

type Plan = { id: string; code: string; name: string; price: string; currency: string; interval: string;
  bank_limit: number | null; user_limit: number | null; storage_mb_limit: number | null; is_active: boolean };
type Tenant = { id: string; name: string; slug: string; status: string; status_reason: string | null; timezone: string;
  reporting_currency: string; country_code: string | null; created_at: string; business_access: boolean;
  usage: { banks: number; users: number; statement_storage_bytes: number };
  subscription: { status: string; expires_at: string | null; plan: Plan } | null };
type Overview = { tenants: number; active_tenants: number; users: number; banks: number; statements: number; jobs: Record<string, number> };
type General = { brand_name: string; support_email: string | null; registration_enabled: boolean; default_plan_id: string | null;
  public_app_url: string; account_email_ready: boolean; smtp: Smtp };
type Smtp = { host: string; port: number; sender: string; username: string; security: string; password_saved: boolean; configured: boolean };
type Row = Record<string, unknown>;
const base = '/platform';
const caption = (key: string) => key.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
const shown = (value: unknown): string => value === null || value === undefined ? '—'
  : typeof value === 'object' ? ('name' in value ? String((value as Row).name) : '—') : String(value);
const errorMessage = (err: unknown) => err instanceof Error ? err.message : 'Unable to save. Please try again.';
function Feedback({ children, error }: { children: ReactNode; error?: boolean }) {
  return <p role={error ? 'alert' : 'status'} className={`rounded-lg border p-3 text-sm ${error ? 'border-red-200 bg-red-50 text-red-800' : 'border-olive-200 bg-olive-50 text-olive-800'}`}>{children}</p>;
}

function Rows({ data, columns, actions }: { data: Row[]; columns: string[]; actions?: (row: Row) => ReactNode }) {
  if (!data.length) return <p className="py-10 text-center text-sm text-muted">No records found.</p>;
  return <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-line text-xs text-muted">
    {columns.map((c) => <th key={c} className="p-3 font-medium whitespace-nowrap">{caption(c)}</th>)}{actions && <th className="p-3">Actions</th>}
  </tr></thead><tbody>{data.map((r) => <tr key={shown(r.id)} className="border-b border-line last:border-0">
    {columns.map((c) => <td key={c} className="p-3 max-w-xs break-words">{c === 'status' ? <StatusBadge status={shown(r[c])} /> : shown(r[c])}</td>)}
    {actions && <td className="p-3"><div className="flex flex-wrap gap-2">{actions(r)}</div></td>}
  </tr>)}</tbody></table></div>;
}
function Pager({ data, page, setPage }: { data?: Page<unknown>; page: number; setPage: (n: number) => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-3 text-sm text-muted">
    <span>{data?.total ?? 0} records · Page {page} of {Math.max(1, data?.pages ?? 1)}</span>
    <div className="flex gap-2"><Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page-1)}>Previous</Button>
      <Button variant="secondary" size="sm" disabled={!data || page >= data.pages} onClick={() => setPage(page+1)}>Next</Button></div>
  </div>;
}

export default function SuperAdmin() {
  const allowed = useAuth((s) => s.user?.is_platform_admin);
  const location = useLocation();
  return allowed ? <PlatformPanel key={location.key} /> : <Navigate to="/" replace />;
}

function PlatformPanel() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') ?? 'tenants';
  const tab = ['overview', 'tenants', 'plans', 'settings', 'activity'].includes(requested) ? requested : 'tenants';
  const setTab = (value: string) => setParams({ tab: value });
  const [selected, setSelected] = useState<string | null>(null);
  const qc = useQueryClient();
  const overview = useQuery({ queryKey: ['platform', 'overview'], queryFn: () => request<Overview>(`${base}/overview`), refetchInterval: 15000 });
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => request<Plan[]>(`${base}/plans`) });
  return <div className="space-y-5"><PageHeader eyebrow="Platform management" title="Super Admin"
    subtitle="Manage workspaces, tenant data, people and subscriptions."
    actions={<Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void qc.invalidateQueries({ queryKey: ['platform'] })}>Refresh</Button>} />
    {overview.error && <Feedback error>{errorMessage(overview.error)}</Feedback>}
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
      <StatCard label="Workspaces" value={overview.data?.tenants ?? '—'} sub={`${overview.data?.active_tenants ?? 0} active`} icon={<Building2 className="h-4 w-4" />} />
      <StatCard label="Users" value={overview.data?.users ?? '—'} icon={<Users className="h-4 w-4" />} />
      <StatCard label="Bank accounts" value={overview.data?.banks ?? '—'} icon={<Wallet className="h-4 w-4" />} />
      <StatCard label="Statements" value={overview.data?.statements ?? '—'} icon={<FileText className="h-4 w-4" />} />
    </div>
    <Tabs value={tab} onChange={(t) => { setTab(t); setSelected(null); }} tabs={[
      { value: 'overview', label: 'Platform overview' },
      { value: 'tenants', label: 'Workspaces & data' }, { value: 'plans', label: 'Plans' },
      { value: 'settings', label: 'Platform settings' }, { value: 'activity', label: 'Activity & jobs' }]} />
    {tab === 'overview' && <Card><CardHeader title="Manage the entire platform" subtitle="All organisations, their people, banking data and subscriptions." />
      <div className="grid sm:grid-cols-2 gap-4">{[
        ['tenants', 'Manage organisations', 'Create organisations, manage owners and users, inspect tenant data, suspend or restore access.'],
        ['plans', 'Plans & subscriptions', 'Configure pricing and capacity. Assign each organisation its plan and access expiry.'],
        ['activity', 'Platform operations', 'Review jobs across organisations and track administrator activity.'],
        ['settings', 'Platform configuration', 'Control signup, branding, the default plan and the platform email sender.'],
      ].map(([key, title, description]) => <button key={key} onClick={() => setTab(key)} className="rounded-xl border border-line p-5 text-left hover:bg-surface-2"><p className="font-semibold">{title}</p><p className="mt-2 text-sm text-muted">{description}</p></button>)}</div>
    </Card>}
    {plans.error && <Feedback error>{errorMessage(plans.error)}</Feedback>}
    {tab === 'tenants' && (selected ? <TenantPanel id={selected} plans={plans.data ?? []} back={() => setSelected(null)} /> : <Tenants onSelect={setSelected} />)}
    {tab === 'plans' && <Plans plans={plans.data ?? []} />}
    {tab === 'settings' && <Settings plans={plans.data ?? []} />}
    {tab === 'activity' && <><Card><CardHeader title="Job queue" subtitle="Live job counts across all workspaces" /><div className="flex flex-wrap gap-4">
      {Object.entries(overview.data?.jobs ?? {}).map(([s, n]) => <div key={s} className="rounded-lg border border-line p-4"><StatusBadge status={s} /><p className="mt-2 text-2xl font-semibold">{n}</p></div>)}
    </div></Card><Activity /></>}
  </div>;
}

function Tenants({ onSelect }: { onSelect: (id: string) => void }) {
  const [create, setCreate] = useState(false);
  const [search, setSearch] = useState(''); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['platform', 'tenants', search, status, page], queryFn: () => request<Page<Tenant>>(`${base}/tenants`, { query: { search, status, page } }) });
  return <Card padded={false}><div className="p-5"><CardHeader title="All workspaces" subtitle="Select a workspace to manage its users, banking data and subscription."
    action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreate(true)}>Add workspace</Button>} />
    <div className="flex flex-col sm:flex-row gap-3"><Input placeholder="Search workspace name" aria-label="Search workspaces" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      <Select aria-label="Workspace status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
        <option value="">All statuses</option>{['active', 'suspended', 'archived'].map((s) => <option key={s}>{s}</option>)}</Select></div></div>
    {q.isLoading ? <p className="p-5">Loading workspaces…</p> : q.error ? <Feedback error>{errorMessage(q.error)}</Feedback> : <div className="overflow-x-auto"><table className="w-full text-sm text-left">
      <thead className="border-y border-line text-muted"><tr>{['Workspace', 'Status', 'Plan', 'Usage', 'Action'].map((s) => <th key={s} className="p-4 font-medium">{s}</th>)}</tr></thead>
      <tbody>{q.data?.items.map((t) => <tr key={t.id} className="border-b border-line"><td className="p-4"><p className="font-medium">{t.name}</p><p className="text-xs text-muted">{t.slug}</p></td>
        <td className="p-4"><StatusBadge status={t.status} /></td><td className="p-4">{t.subscription?.plan.name ?? 'No plan'}<p className="text-xs text-muted">{t.subscription?.status}</p></td>
        <td className="p-4 whitespace-nowrap">{t.usage.users} users · {t.usage.banks} banks</td><td className="p-4"><Button variant="secondary" size="sm" onClick={() => onSelect(t.id)}>Manage</Button></td></tr>)}</tbody>
    </table>{q.data?.total === 0 && <p className="p-8 text-center text-muted">No matching workspaces.</p>}</div>}
    <Pager data={q.data} page={page} setPage={setPage} />
    {create && <CreateTenant close={() => setCreate(false)} created={onSelect} />}
  </Card>;
}

function TenantPanel({ id, plans, back }: { id: string; plans: Plan[]; back: () => void }) {
  const [section, setSection] = useState('summary'); const [edit, setEdit] = useState(false); const [sub, setSub] = useState(false);
  const q = useQuery({ queryKey: ['platform', 'tenant', id], queryFn: () => request<Tenant>(`${base}/tenants/${id}`) });
  const t = q.data;
  return <div className="space-y-4"><Button variant="ghost" icon={<ArrowLeft className="h-4 w-4" />} onClick={back}>All workspaces</Button>
    {q.error && <Feedback error>{errorMessage(q.error)}</Feedback>}
    {t && <><Card><CardHeader title={t.name} subtitle={`${t.slug} · ${t.timezone} · ${t.reporting_currency}`}
      action={<div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => setEdit(true)}>Edit workspace</Button><Button onClick={() => setSub(true)}>Manage subscription</Button></div>} />
      <div className="flex flex-wrap gap-3 items-center"><StatusBadge status={t.status} /><span className="text-sm text-muted">{t.business_access ? 'Workspace access enabled' : 'Workspace access restricted'}</span></div>
      {t.status_reason && <p className="mt-3 text-sm text-muted">{t.status_reason}</p>}</Card>
      <Tabs value={section} onChange={setSection} tabs={['summary', 'users', 'accounts', 'statements', 'transactions', 'jobs', 'audit'].map((value) => ({ value, label: caption(value) }))} />
      {section === 'summary' ? <div className="grid md:grid-cols-2 gap-4"><Card><CardHeader title="Subscription" /><dl className="space-y-3 text-sm">
        <div>Plan: <strong>{t.subscription?.plan.name ?? 'No plan'}</strong></div><div>Status: {t.subscription?.status ?? '—'}</div>
        <div>Expiry: {t.subscription?.expires_at ? new Date(t.subscription.expires_at).toLocaleString() : 'No expiry'}</div>
        <div>Listed price: {t.subscription?.plan.currency} {t.subscription?.plan.price} / {t.subscription?.plan.interval}</div></dl>
        <p className="mt-4 text-xs text-muted">Subscriptions are assigned by the administrator. Payment collection is not connected.</p></Card>
        <Card><CardHeader title="Usage & limits" /><div className="space-y-3 text-sm">
          <p>Bank accounts: <strong>{t.usage.banks} / {t.subscription?.plan.bank_limit ?? 'Unlimited'}</strong></p>
          <p>User seats: <strong>{t.usage.users} / {t.subscription?.plan.user_limit ?? 'Unlimited'}</strong></p>
          <p>Original statement storage: <strong>{(t.usage.statement_storage_bytes / 1048576).toFixed(2)} MB / {t.subscription?.plan.storage_mb_limit === null ? 'Unlimited' : `${t.subscription?.plan.storage_mb_limit ?? '—'} MB`}</strong></p>
        </div></Card></div> : <TenantData key={`${id}:${section}`} id={id} section={section} />}
      <EditTenant tenant={t} open={edit} close={() => setEdit(false)} /><Subscription tenant={t} plans={plans} open={sub} close={() => setSub(false)} />
    </>}
  </div>;
}

function EditTenant({ tenant: t, open, close }: { tenant: Tenant; open: boolean; close: () => void }) {
  const [name, setName] = useState(t.name); const [status, setStatus] = useState(t.status); const [reason, setReason] = useState('');
  const [timezone, setTimezone] = useState(t.timezone); const [currency, setCurrency] = useState(t.reporting_currency);
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const qc = useQueryClient();
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); setError(''); try {
    await request(`${base}/tenants/${t.id}`, { method: 'PATCH', body: { name, status, reason, timezone, reporting_currency: currency } });
    await qc.invalidateQueries({ queryKey: ['platform'] }); close();
  } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); } }
  return <Modal open={open} onClose={close} title="Edit workspace"><form onSubmit={(e) => void save(e)} className="space-y-4">
    <Field label="Workspace name"><Input required value={name} onChange={(e) => setName(e.target.value)} /></Field>
    <div className="grid sm:grid-cols-2 gap-4"><Field label="Time zone"><Input required value={timezone} onChange={(e) => setTimezone(e.target.value)} /></Field>
      <Field label="Reporting currency"><Input required pattern="[A-Z]{3}" maxLength={3} value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></Field></div>
    <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value)}>{['active', 'suspended', 'archived'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
    {status !== t.status && <><Field label="Reason for status change"><Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <Feedback>{status === 'active' ? 'The workspace can sign in again. Cancelled jobs require a new run.' : 'Signing in and automation will stop. Financial records remain available for restoration.'}</Feedback></>}
    {error && <Feedback error>{error}</Feedback>}<div className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Cancel</Button><Button type="submit" loading={saving}>Save workspace</Button></div>
  </form></Modal>;
}

function Subscription({ tenant: t, plans, open, close }: { tenant: Tenant; plans: Plan[]; open: boolean; close: () => void }) {
  const [plan, setPlan] = useState(t.subscription?.plan.id ?? plans[0]?.id ?? ''); const [status, setStatus] = useState(t.subscription?.status ?? 'active');
  const [expiry, setExpiry] = useState(t.subscription?.expires_at?.slice(0, 10) ?? ''); const [reason, setReason] = useState('');
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const qc = useQueryClient();
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); setError(''); try {
    await request(`${base}/tenants/${t.id}/subscription`, { method: 'PUT', body: { plan_id: plan, status, expires_at: expiry ? new Date(`${expiry}T23:59:59`).toISOString() : null, reason } });
    await qc.invalidateQueries({ queryKey: ['platform'] }); close();
  } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); } }
  return <Modal open={open} onClose={close} title="Manage subscription"><form className="space-y-4" onSubmit={(e) => void save(e)}>
    <Field label="Plan"><Select required value={plan} onChange={(e) => setPlan(e.target.value)}>{plans.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.currency} {p.price}/{p.interval}</option>)}</Select></Field>
    <Field label="Subscription status"><Select value={status} onChange={(e) => setStatus(e.target.value)}>{['active', 'trialing', 'past_due', 'cancelled'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
    <Field label="Access until" hint="Leave empty for no expiry. End of this date in your local time zone."><Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
    <Field label="Reason"><Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    <p className="text-xs text-muted">Past due, cancelled or expired subscriptions stop banking operations. This does not charge a payment method.</p>
    {error && <Feedback error>{error}</Feedback>}<Button type="submit" loading={saving}>Save subscription</Button>
  </form></Modal>;
}

function TenantData({ id, section }: { id: string; section: string }) {
  const [newUser, setNewUser] = useState(false);
  const [page, setPage] = useState(1); const [editing, setEditing] = useState<Row | null>(null); const [message, setMessage] = useState(''); const [error, setError] = useState('');
  const q = useQuery({ queryKey: ['platform', 'data', id, section, page], queryFn: () => request<Page<Row>>(`${base}/tenants/${id}/data/${section}`, { query: { page } }) });
  async function action(row: Row, action: string) { setError(''); setMessage(''); try {
    await request(`${base}/tenants/${id}/users/${shown(row.id)}/${action}`, { method: 'POST' });
    setMessage(action === 'logout' ? 'All sessions revoked.' : 'Account email queued. Delivery status is shown under Jobs.');
  } catch (e) { setError(errorMessage(e)); } }
  async function cancelJob(row: Row) { setError(''); setMessage(''); try {
    await request(`${base}/tenants/${id}/jobs/${shown(row.id)}/cancel`, { method: 'POST' });
    setMessage('Job cancellation requested.'); await q.refetch();
  } catch (e) { setError(errorMessage(e)); } }
  const columns: Record<string, string[]> = { users: ['full_name', 'email', 'role', 'is_active'], accounts: ['nickname', 'institution', 'country_code', 'currency', 'account_number_masked'],
    statements: ['created_at', 'source', 'currency', 'processing_status', 'transaction_count'], transactions: ['booking_date', 'description', 'debit', 'credit', 'currency'],
    jobs: ['created_at', 'job_type', 'status', 'progress', 'error_code'], audit: ['ts', 'actor_label', 'action', 'outcome'] };
  return <Card padded={false}>{section === 'users' && <div className="p-4 flex justify-end"><Button icon={<Plus className="h-4 w-4" />} onClick={() => setNewUser(true)}>Add user</Button></div>}
    {newUser && <NewUser tenantId={id} close={() => setNewUser(false)} />}
    {message && <Feedback>{message}</Feedback>}{(error || q.error) && <Feedback error>{error || errorMessage(q.error)}</Feedback>}
    {q.isLoading ? <p className="p-5">Loading {section}…</p> : <Rows data={q.data?.items ?? []} columns={columns[section] ?? []} actions={section === 'users' ? (r) => <>
      {!r.is_platform_admin && <Button size="sm" variant="secondary" onClick={() => setEditing(r)}>Edit</Button>}
      <Button size="sm" variant="secondary" onClick={() => void action(r, 'logout')}>Sign out</Button>
      <Button size="sm" variant="secondary" onClick={() => void action(r, 'reset-password')}>Reset email</Button>
      {!r.email_verified_at && <Button size="sm" variant="secondary" onClick={() => void action(r, 'verify-email')}>Verify email</Button>}
    </> : section === 'statements' ? (r) => <>{r.file ? <Button size="sm" variant="secondary" onClick={() => void download(`${base}/tenants/${id}/statements/${shown(r.id)}/file`).catch((e: unknown) => setError(errorMessage(e)))}>Original file</Button> : null}
      <StatementImage tenantId={id} statementId={shown(r.id)} /></> : section === 'jobs' ? (r) => ['queued', 'running', 'retry_scheduled', 'awaiting_user'].includes(shown(r.status))
        ? <Button size="sm" variant="secondary" onClick={() => void cancelJob(r)}>Cancel job</Button> : null : undefined} />}
    <Pager data={q.data} page={page} setPage={setPage} />{editing && <EditUser tenantId={id} user={editing} close={() => setEditing(null)} />}
  </Card>;
}

function EditUser({ tenantId, user, close }: { tenantId: string; user: Row; close: () => void }) {
  const [role, setRole] = useState(shown(user.role)); const [active, setActive] = useState(Boolean(user.is_active)); const [name, setName] = useState(shown(user.full_name));
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const qc = useQueryClient();
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); try {
    await request(`${base}/tenants/${tenantId}/users/${shown(user.id)}`, { method: 'PATCH', body: { role, is_active: active, full_name: name } });
    await qc.invalidateQueries({ queryKey: ['platform'] }); close();
  } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); } }
  return <Modal open onClose={close} title="Manage user" description={shown(user.email)}><form onSubmit={(e) => void save(e)} className="space-y-4">
    <Field label="Full name"><Input required value={name} onChange={(e) => setName(e.target.value)} /></Field>
    <Field label="Workspace role"><Select value={role} onChange={(e) => setRole(e.target.value)}>{['owner', 'admin', 'analyst', 'viewer'].map((r) => <option key={r}>{r}</option>)}</Select></Field>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active user</label>
    <p className="text-xs text-muted">Saving revokes current sessions. The user signs in again with the updated access.</p>
    {error && <Feedback error>{error}</Feedback>}<Button type="submit" loading={saving}>Save user</Button>
  </form></Modal>;
}

function NewUser({ tenantId, close }: { tenantId: string; close: () => void }) {
  const [form, setForm] = useState({ full_name: '', email: '', password: '', role: 'viewer' });
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const qc = useQueryClient();
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); try {
    await request(`${base}/tenants/${tenantId}/users`, { method: 'POST', body: form });
    await qc.invalidateQueries({ queryKey: ['platform'] }); close();
  } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); } }
  return <Modal open onClose={close} title="Add workspace user"><form onSubmit={(e) => void save(e)} className="space-y-4">
    {(['full_name', 'email', 'password'] as const).map((key) => <Field key={key} label={key === 'password' ? 'Initial password' : caption(key)}>
      <Input required minLength={key === 'password' ? 12 : undefined} type={key === 'password' ? 'password' : key === 'email' ? 'email' : 'text'} autoComplete={key === 'password' ? 'new-password' : 'off'}
        value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} /></Field>)}
    <Field label="Workspace role"><Select value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}>{['viewer', 'analyst', 'admin', 'owner'].map((r) => <option key={r}>{r}</option>)}</Select></Field>
    <p className="text-xs text-muted">The user receives a verification email before signing in. User seat limits apply.</p>
    {error && <Feedback error>{error}</Feedback>}<Button type="submit" loading={saving}>Create user & send verification</Button>
  </form></Modal>;
}

function Plans({ plans }: { plans: Plan[] }) {
  const [edit, setEdit] = useState<Plan | 'new' | null>(null);
  return <Card><CardHeader title="Subscription plans" subtitle="Set prices and workspace limits. A blank limit means unlimited."
    action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setEdit('new')}>Add plan</Button>} />
    <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{plans.map((p) => <div key={p.id} className="rounded-xl border border-line p-5 space-y-3"><div className="flex justify-between gap-2"><h3 className="font-semibold">{p.name}</h3><StatusBadge status={p.is_active ? 'active' : 'archived'} /></div>
      <p className="text-2xl font-semibold">{p.currency} {p.price}<span className="text-xs text-muted"> /{p.interval}</span></p>
      <p className="text-sm text-muted">Banks: {p.bank_limit ?? 'Unlimited'} · Users: {p.user_limit ?? 'Unlimited'}</p><p className="text-sm text-muted">Statement storage: {p.storage_mb_limit === null ? 'Unlimited' : `${p.storage_mb_limit} MB`}</p>
      <Button variant="secondary" size="sm" onClick={() => setEdit(p)}>Edit plan</Button></div>)}</div>
    {edit && <EditPlan plan={edit === 'new' ? null : edit} close={() => setEdit(null)} />}
  </Card>;
}

function EditPlan({ plan, close }: { plan: Plan | null; close: () => void }) {
  const [form, setForm] = useState({ code: plan?.code ?? '', name: plan?.name ?? '', price: plan?.price ?? '0', currency: plan?.currency ?? 'INR', interval: plan?.interval ?? 'monthly',
    bank_limit: plan?.bank_limit?.toString() ?? '', user_limit: plan?.user_limit?.toString() ?? '', storage_mb_limit: plan?.storage_mb_limit?.toString() ?? '', is_active: plan?.is_active ?? true });
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const qc = useQueryClient();
  const update = (key: string, value: string | boolean) => setForm((f) => ({ ...f, [key]: value }));
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); try {
    await request(`${base}/plans${plan ? `/${plan.id}` : ''}`, { method: plan ? 'PUT' : 'POST', body: { ...form,
      bank_limit: form.bank_limit === '' ? null : Number(form.bank_limit), user_limit: form.user_limit === '' ? null : Number(form.user_limit), storage_mb_limit: form.storage_mb_limit === '' ? null : Number(form.storage_mb_limit) } });
    await qc.invalidateQueries({ queryKey: ['platform'] }); close();
  } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); } }
  return <Modal open onClose={close} title={plan ? 'Edit plan' : 'Add plan'}><form onSubmit={(e) => void save(e)} className="space-y-4">
    <div className="grid sm:grid-cols-2 gap-3">{(['name', 'code', 'price', 'currency'] as const).map((k) => <Field key={k} label={caption(k)}><Input required value={form[k]} onChange={(e) => update(k, e.target.value)} type={k === 'price' ? 'number' : 'text'} min={k === 'price' ? 0 : undefined} step={k === 'price' ? '.01' : undefined} /></Field>)}</div>
    <Field label="Billing interval"><Select value={form.interval} onChange={(e) => update('interval', e.target.value)}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></Select></Field>
    <div className="grid sm:grid-cols-3 gap-3">{(['bank_limit', 'user_limit', 'storage_mb_limit'] as const).map((k) => <Field key={k} label={caption(k)} hint="Blank = unlimited"><Input type="number" min={k === 'bank_limit' ? 0 : 1} value={form[k]} onChange={(e) => update(k, e.target.value)} /></Field>)}</div>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => update('is_active', e.target.checked)} /> Available for new subscriptions</label>
    {plan && <p className="text-xs text-muted">Changes apply to existing subscribers of this plan. Existing records are preserved if a lower limit is reached.</p>}
    {error && <Feedback error>{error}</Feedback>}<Button type="submit" loading={saving}>Save plan</Button>
  </form></Modal>;
}

function Settings({ plans }: { plans: Plan[] }) {
  const q = useQuery({ queryKey: ['platform', 'settings'], queryFn: () => request<General>(`${base}/settings`) });
  return q.error ? <Feedback error>{errorMessage(q.error)}</Feedback> : q.data ? <SettingsForm key={q.dataUpdatedAt} initial={q.data} plans={plans} /> : <p>Loading platform settings…</p>;
}
function SettingsForm({ initial, plans }: { initial: General; plans: Plan[] }) {
  const [brand, setBrand] = useState(initial.brand_name); const [email, setEmail] = useState(initial.support_email ?? '');
  const [registration, setRegistration] = useState(initial.registration_enabled); const [plan, setPlan] = useState(initial.default_plan_id ?? plans.find((p) => p.code === 'free')?.id ?? '');
  const [error, setError] = useState(''); const [saved, setSaved] = useState(false); const [saving, setSaving] = useState(false); const qc = useQueryClient();
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); setError(''); setSaved(false); try {
    await request(`${base}/settings`, { method: 'PUT', body: { brand_name: brand, support_email: email || null, registration_enabled: registration, default_plan_id: plan } });
    qc.setQueryData(['public-brand'], (old: { brand_name?: string } | undefined) => ({ ...old, brand_name: brand }));
    setSaved(true); await qc.invalidateQueries({ queryKey: ['platform', 'settings'] });
  } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); } }
  return <div className="grid lg:grid-cols-2 gap-4"><Card><CardHeader title="General & signup" /><form className="space-y-4" onSubmit={(e) => void save(e)}>
    <Field label="Platform name"><Input required value={brand} onChange={(e) => setBrand(e.target.value)} /></Field><Field label="Support email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
    <Field label="Default signup plan"><Select required value={plan} onChange={(e) => setPlan(e.target.value)}>{plans.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={registration} onChange={(e) => setRegistration(e.target.checked)} /> Allow new workspace registration</label>
    {error && <Feedback error>{error}</Feedback>}{saved && <Feedback>Platform settings saved.</Feedback>}<Button type="submit" loading={saving}>Save settings</Button>
  </form></Card><div className="space-y-4"><SmtpSettings initial={initial.smtp} /><Card><CardHeader title="Hosting & payments" /><div className="space-y-4 text-sm"><p>Account email: <strong>{initial.account_email_ready ? 'Configured' : 'Not configured'}</strong></p>
    <p className="break-all">Public address: {initial.public_app_url}</p><p className="text-muted">Account security email uses the platform sender. Customer SMTP settings stay separate.</p>
    <p className="text-muted">Payment collection: not connected.</p></div></Card></div></div>;
}

function CreateTenant({ close, created }: { close: () => void; created: (id: string) => void }) {
  const [form, setForm] = useState({ organisation: '', full_name: '', email: '', password: '', reporting_currency: 'INR', timezone: 'Asia/Kolkata' });
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const qc = useQueryClient();
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); try {
    const t = await request<Tenant>(`${base}/tenants`, { method: 'POST', body: form });
    await qc.invalidateQueries({ queryKey: ['platform'] }); close(); created(t.id);
  } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); } }
  return <Modal open onClose={close} title="Add workspace" description="A new tenant with its own owner and data."><form onSubmit={(e) => void save(e)} className="space-y-4">
    {Object.entries({ organisation: 'Workspace name', full_name: 'Owner name', email: 'Owner email', password: 'Initial owner password', reporting_currency: 'Reporting currency', timezone: 'Time zone' }).map(([key, label]) =>
      <Field key={key} label={label} hint={key === 'password' ? 'At least 12 characters, including uppercase, lowercase and a number.' : undefined}>
        <Input required type={key === 'password' ? 'password' : key === 'email' ? 'email' : 'text'} autoComplete={key === 'password' ? 'new-password' : 'off'}
          minLength={key === 'password' ? 12 : undefined} value={form[key as keyof typeof form]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
      </Field>)}
    <p className="text-xs text-muted">The owner receives a verification email and verifies before signing in. The default signup plan applies. Banking automation starts only when configured.</p>
    {error && <Feedback error>{error}</Feedback>}<Button type="submit" loading={saving}>Create workspace & email owner</Button>
  </form></Modal>;
}

function SmtpSettings({ initial }: { initial: Smtp }) {
  const [form, setForm] = useState({ ...initial, password: '' }); const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  async function save(e: FormEvent) { e.preventDefault(); setSaving(true); setError(''); setMessage(''); try {
    await request(`${base}/smtp`, { method: 'PUT', body: { host: form.host, port: Number(form.port), sender: form.sender, username: form.username,
      security: form.security, ...(form.password ? { password: form.password } : {}) } });
    setForm((f) => ({ ...f, password: '', password_saved: Boolean(f.password || f.password_saved) })); setMessage('Platform SMTP saved.');
    void qc.invalidateQueries({ queryKey: ['platform', 'overview'] });
  } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); } }
  async function check() { setSaving(true); setError(''); setMessage(''); try {
    const response = await request<{ message: string }>(`${base}/smtp/check`, { method: 'POST' }); setMessage(response.message);
  } catch (e) { setError(errorMessage(e)); } finally { setSaving(false); } }
  return <Card><CardHeader title="Platform email sender" subtitle="Used for registration, password resets and default target-balance alerts." /><form className="space-y-4" onSubmit={(e) => void save(e)}>
    <div className="grid sm:grid-cols-2 gap-3"><Field label="SMTP host"><Input required value={form.host} onChange={(e) => setForm((f) => ({ ...f, host: e.target.value }))} /></Field>
      <Field label="Port"><Input required type="number" min={1} max={65535} value={form.port} onChange={(e) => setForm((f) => ({ ...f, port: Number(e.target.value) }))} /></Field></div>
    <Field label="Encryption"><Select value={form.security} onChange={(e) => setForm((f) => ({ ...f, security: e.target.value }))}><option value="starttls">STARTTLS</option><option value="ssl">SSL</option></Select></Field>
    <Field label="Sender email"><Input required type="email" value={form.sender} onChange={(e) => setForm((f) => ({ ...f, sender: e.target.value }))} /></Field>
    <Field label="Username"><Input autoComplete="off" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} /></Field>
    <Field label="SMTP app password" hint={form.password_saved ? 'Password saved. Leave blank to keep it for the same server.' : 'Use the email provider’s SMTP or app password.'}>
      <Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} /></Field>
    {error && <Feedback error>{error}</Feedback>}{message && <Feedback>{message}</Feedback>}<div className="flex flex-wrap gap-2"><Button type="submit" loading={saving}>Save sender</Button><Button variant="secondary" disabled={saving} onClick={() => void check()}>Check saved connection</Button></div>
  </form></Card>;
}

function StatementImage({ tenantId, statementId }: { tenantId: string; statementId: string }) {
  const [open, setOpen] = useState(false);
  return <><Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Bank screenshot</Button><Modal open={open} onClose={() => setOpen(false)} title="Bank statement screenshot" size="xl">
    {open && <EvidenceImage path={`${base}/tenants/${tenantId}/statements/${statementId}/screenshot`} title="Captured bank statement" />}
  </Modal></>;
}
function Activity() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['platform', 'audit', page], queryFn: () => request<Page<Row>>(`${base}/audit`, { query: { page } }) });
  return <Card padded={false}><div className="p-5"><CardHeader title="Platform audit trail" subtitle="Administrator changes, tenant data access and security actions" /></div>
    {q.error ? <Feedback error>{errorMessage(q.error)}</Feedback> : <Rows data={q.data?.items ?? []} columns={['ts', 'actor_label', 'action', 'tenant_id', 'outcome']} />}
    <Pager data={q.data} page={page} setPage={setPage} /></Card>;
}
