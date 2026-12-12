/* featureos:table-standard-format1@1.8.2 */
import { useQuery } from '@tanstack/react-query';
import { Activity, Mail, Pencil, Send } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Field, Initials, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/layout';
import { DataTable } from '@/components/ui/DataTable';
import { request } from '@/services/http';
import { accountsApi } from '@/services/api';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { useAuth } from '@/stores/auth';

interface ManagedUser { id: string; full_name: string; email: string; role: string; role_name: string; is_active: boolean; last_login_at: string | null; account_ids: string[] | null; permissions: string[] }
export function UserManagement() {
  const me = useAuth((s) => s.user);
  const users = useQuery({ queryKey: ['users'], queryFn: () => request<ManagedUser[]>('/users') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => request<{code: string; name: string; permissions: string[]}[]>('/users/roles') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [f, setF] = useState({ full_name: '', email: '', role: 'viewer' });
  const [edit, setEdit] = useState<ManagedUser | null>(null);
  const [activity, setActivity] = useState<string | null>(null);
  const log = useQuery({ queryKey: ['user-activity', activity], queryFn: () => request<{ id: string; action: string; ts: string }[]>(`/users/${activity}/activity`), enabled: !!activity });
  const invite = useAction(() => request('/users/invite', { method: 'POST', body: f }), { success: 'Invitation queued — check SMTP delivery history', invalidate: [['users'], ['email-history']], onSuccess: () => setInviteOpen(false) });
  const resend = useAction((id: string) => request(`/users/${id}/resend-invitation`, { method: 'POST' }), { success: 'Invitation queued' });
  const save = useAction(() => {
    const original = users.data?.find((u) => u.id === edit!.id);
    return request(`/users/${edit!.id}`, { method: 'PATCH', body: { full_name: edit!.full_name, email: edit!.email,
      ...(edit!.id !== me?.id ? { role: edit!.role, account_ids: edit!.account_ids, permissions: edit!.permissions } : {}),
      ...(original?.is_active !== edit!.is_active ? { is_active: edit!.is_active } : {}) } });
  },
    { success: 'User access updated', invalidate: [['users']], onSuccess: () => setEdit(null) });
  const self = edit?.id === me?.id;
  return <div className="mt-2">
    <DataTable rows={users.data} loading={users.isLoading} error={users.error} onRetry={() => users.refetch()} rowKey={(u) => u.id} pageSize={20} ariaLabel="Users"
      toolbar={{ search: { placeholder: 'Search name, email or role' }, exportName: 'users',
        summary: users.data && `${users.data.filter((u) => u.is_active).length} active of ${users.data.length}`,
        actions: <Button size="sm" variant="secondary" icon={<Mail className="h-3.5 w-3.5" />} onClick={() => setInviteOpen(true)}>Invite user by email</Button> }}
      rowActions={(u) => [
        { label: 'Edit / manage', icon: <Pencil />, onClick: () => setEdit({ ...u }) },
        { label: 'Resend invitation', icon: <Send />, onClick: () => resend.mutate(u.id) },
        { label: 'Activity', icon: <Activity />, hint: 'Recent sign-ins and changes', onClick: () => setActivity(u.id) },
      ]}
      columns={[
      { key: 'name', header: 'User', label: 'User', type: 'text', fill: true, sortable: true, mobile: 'title', value: (u) => `${u.full_name} ${u.email}`, cell: (u) => <div className="flex items-center gap-3 min-w-0"><Initials name={u.full_name} size="sm" className="rounded-full" />
        <div className="min-w-0"><p className="font-medium text-ink truncate">{u.full_name}{u.id === me?.id && <span className="ml-1.5 text-[11px] font-normal text-muted">(you)</span>}</p><p className="text-[12.5px] text-muted truncate">{u.email}</p></div></div> },
      { key: 'role', header: 'Role', label: 'Role', type: 'badge', sortable: true, filterable: true, value: (u) => u.role_name, cell: (u) => <Badge tone={u.role === 'owner' ? 'brand' : 'neutral'}>{u.role_name}</Badge> },
      { key: 'status', header: 'Status', label: 'Status', type: 'status', mobile: 'meta', sortable: true, filterable: true, value: (u) => u.is_active ? 'active' : 'inactive', cell: (u) => <StatusBadge status={u.is_active ? 'active' : 'inactive'} /> },
      { key: 'access', header: 'Account access', label: 'Account access', type: 'text', value: (u) => u.account_ids === null ? 'All organisation accounts' : `${u.account_ids.length} accounts`, cell: (u) => <span className="text-[13px]">{u.account_ids === null ? 'All organisation accounts' : <span className="num">{u.account_ids.length} accounts</span>}</span> },
      { key: 'last', header: 'Last sign-in', label: 'Last sign-in', type: 'date', sortable: true, value: (u) => u.last_login_at ?? '', cell: (u) => <span className="text-[13px] text-muted num">{u.last_login_at ? new Date(u.last_login_at).toLocaleString('en-GB') : 'Never'}</span> },
    ]} />
    <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite user" description="They receive an email link to set their own password."
      footer={<><Button variant="outline" onClick={() => setInviteOpen(false)}>Cancel</Button><Button type="submit" form="invite-user" loading={invite.isPending}>Send invitation</Button></>}>
      <form id="invite-user" className="space-y-4" onSubmit={(e) => { e.preventDefault(); invite.mutate(undefined); }}>
      {invite.error && <Notice tone="danger">{errorText(invite.error)}</Notice>}
      <Field label="Full name"><Input required value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
      <Field label="Email"><Input required type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{roles.data?.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Select></Field>
    </form></Modal>
    <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit user and account access" description={edit?.email} size="xl"
      footer={edit && <><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button type="submit" form="edit-user" loading={save.isPending}>Save user</Button></>}>
      {edit && <form id="edit-user" className="space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
      {self && <Notice>You are editing your own account. Role, status and access scope can only be changed by another administrator.</Notice>}
      <section><p className="eyebrow mb-3">Identity</p><div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name"><Input required value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></Field>
        <Field label="Email"><Input required type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
      </div></section>
      <section><p className="eyebrow mb-3">Access</p><div className="grid gap-4 sm:grid-cols-3">
        <Field label="Role"><Select disabled={self} value={edit.role} onChange={(e) => { const role = roles.data?.find((r) => r.code === e.target.value); setEdit({ ...edit, role: e.target.value, permissions: role?.permissions ?? [] }); }}>{roles.data?.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Select></Field>
        <Field label="Status"><Select disabled={self} value={String(edit.is_active)} onChange={(e) => setEdit({ ...edit, is_active: e.target.value === 'true' })}><option value="true">Active</option><option value="false">Inactive / revoke access</option></Select></Field>
        <Field label="Account scope"><Select disabled={self} value={edit.account_ids === null ? 'all' : 'selected'} onChange={(e) => setEdit({ ...edit, account_ids: e.target.value === 'all' ? null : [] })}><option value="all">All organisation accounts</option><option value="selected">Selected accounts</option></Select></Field>
      </div>
      {edit.account_ids !== null && <Field className="mt-4" label="Permitted accounts" hint="Hold Ctrl / Cmd to select several."><Select disabled={self} multiple className="min-h-28" value={edit.account_ids} onChange={(e) => setEdit({ ...edit, account_ids: Array.from(e.target.selectedOptions, (o) => o.value) })}>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.nickname}</option>)}</Select></Field>}
      </section>
      <Notice>Selected-account users cannot manage organisation-wide schedules, SMTP or users. Permissions can only be reduced within the selected role.</Notice>
      <Field label="Permissions" hint={`${edit.permissions.length} selected`}><Select disabled={self} multiple className="min-h-40" value={edit.permissions} onChange={(e) => setEdit({ ...edit, permissions: Array.from(e.target.selectedOptions, (o) => o.value) })}>{roles.data?.find((r) => r.code === edit.role)?.permissions.map((p) => <option key={p}>{p}</option>)}</Select></Field>
    </form>}</Modal>
    <Modal open={!!activity} onClose={() => setActivity(null)} title="User activity" size="lg"><div className="-mx-5 -my-5"><DataTable rows={log.data} loading={log.isLoading} error={log.error} onRetry={() => log.refetch()} rowKey={(a) => a.id} density="compact" pageSize={20} ariaLabel="User activity"
      toolbar={{ search: true, exportName: 'user-activity', columns: false }}
      columns={[{ key: 'action', header: 'Action', label: 'Action', type: 'text', fill: true, sortable: true, filterable: true, mobile: 'title', value: (a) => a.action, cell: (a) => a.action },
        { key: 'time', header: 'Time', label: 'Time', type: 'date', align: 'right', sortable: true, mobile: 'meta', value: (a) => a.ts, cell: (a) => <span className="text-muted">{new Date(a.ts).toLocaleString('en-GB')}</span> }]} /></div></Modal>
  </div>;
}
