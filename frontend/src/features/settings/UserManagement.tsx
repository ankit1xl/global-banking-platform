import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Field, Input, Select } from '@/components/ui/primitives';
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
  const [search, setSearch] = useState('');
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
  return <div className="mt-4"><div className="flex gap-2 mb-3"><Button onClick={() => setInviteOpen(true)}>Invite user by email</Button></div>
    <Input aria-label="Search users" placeholder="Search name, email or role" value={search} className="mb-3" onChange={(e) => setSearch(e.target.value)} />
    <DataTable rows={users.data?.filter((u) => `${u.full_name} ${u.email} ${u.role_name}`.toLowerCase().includes(search.toLowerCase()))} loading={users.isLoading} error={users.error} rowKey={(u) => u.id} columns={[
      { key: 'name', header: 'User', cell: (u) => u.full_name },
      { key: 'email', header: 'Email', cell: (u) => u.email },
      { key: 'role', header: 'Role', cell: (u) => u.role_name },
      { key: 'last', header: 'Last sign-in', cell: (u) => u.last_login_at ? new Date(u.last_login_at).toLocaleString('en-GB') : 'Never' },
      { key: 'status', header: 'Status', cell: (u) => u.is_active ? 'Active' : 'Inactive' },
      { key: 'access', header: 'Account access', cell: (u) => u.account_ids === null ? 'All organisation accounts' : `${u.account_ids.length} accounts` },
      { key: 'actions', header: 'Actions', cell: (u) => <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => setEdit({ ...u })}>Edit / manage</Button><Button size="sm" variant="outline" onClick={() => resend.mutate(u.id)}>Resend invitation</Button><Button size="sm" variant="outline" onClick={() => setActivity(u.id)}>Activity</Button></div> },
    ]} />
    <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite user"><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); invite.mutate(undefined); }}>
      {invite.error && <Notice tone="danger">{errorText(invite.error)}</Notice>}
      <Field label="Full name"><Input required value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
      <Field label="Email"><Input required type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      <Field label="Role"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{roles.data?.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Select></Field>
      <Button type="submit" loading={invite.isPending}>Send invitation</Button>
    </form></Modal>
    <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit user and account access" size="xl">{edit && <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
      {save.error && <Notice tone="danger">{errorText(save.error)}</Notice>}
      <Field label="Full name"><Input required value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></Field>
      <Field label="Email"><Input required type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
      <Field label="Role"><Select disabled={edit.id === me?.id} value={edit.role} onChange={(e) => { const role = roles.data?.find((r) => r.code === e.target.value); setEdit({ ...edit, role: e.target.value, permissions: role?.permissions ?? [] }); }}>{roles.data?.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Select></Field>
      <Field label="Status"><Select disabled={edit.id === me?.id} value={String(edit.is_active)} onChange={(e) => setEdit({ ...edit, is_active: e.target.value === 'true' })}><option value="true">Active</option><option value="false">Inactive / revoke access</option></Select></Field>
      <Field label="Account scope"><Select disabled={edit.id === me?.id} value={edit.account_ids === null ? 'all' : 'selected'} onChange={(e) => setEdit({ ...edit, account_ids: e.target.value === 'all' ? null : [] })}><option value="all">All organisation accounts</option><option value="selected">Selected accounts</option></Select></Field>
      {edit.account_ids !== null && <Field label="Permitted accounts"><Select disabled={edit.id === me?.id} multiple className="min-h-28" value={edit.account_ids} onChange={(e) => setEdit({ ...edit, account_ids: Array.from(e.target.selectedOptions, (o) => o.value) })}>{accounts.data?.map((a) => <option key={a.id} value={a.id}>{a.nickname}</option>)}</Select></Field>}
      <Notice>Selected-account users cannot manage organisation-wide schedules, SMTP or users. Permissions can only be reduced within the selected role.</Notice>
      <Field label="Permissions"><Select disabled={edit.id === me?.id} multiple className="min-h-40" value={edit.permissions} onChange={(e) => setEdit({ ...edit, permissions: Array.from(e.target.selectedOptions, (o) => o.value) })}>{roles.data?.find((r) => r.code === edit.role)?.permissions.map((p) => <option key={p}>{p}</option>)}</Select></Field>
      <Button type="submit" loading={save.isPending}>Save user</Button>
    </form>}</Modal>
    <Modal open={!!activity} onClose={() => setActivity(null)} title="User activity"><DataTable rows={log.data} loading={log.isLoading} error={log.error} rowKey={(a) => a.id} columns={[{ key: 'action', header: 'Action', cell: (a) => a.action }, { key: 'time', header: 'Time', cell: (a) => new Date(a.ts).toLocaleString('en-GB') }]} /></Modal>
  </div>;
}
