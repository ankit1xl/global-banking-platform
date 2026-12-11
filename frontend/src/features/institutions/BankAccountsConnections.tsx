import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { accountsApi, institutionsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import type { Account } from '@/types/api';
import { Badge, Button, Card, CardHeader, Field, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { Notice, StatCard } from '@/components/ui/layout';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { dateTime } from '@/utils/format';

type StateKey = 'connected' | 'upload' | 'approval' | 'error' | 'pending' | 'disconnected' | 'demo';
function connectionState(account: Account): {key:StateKey;label:string;tone:'success'|'info'|'warning'|'danger'|'neutral'|'demo'} {
  const c=account.connection;
  if(account.is_demo || c?.is_demo || c?.environment==='demo') return {key:'demo',label:'Demo account',tone:'demo'};
  if(c?.environment==='sandbox') return {key:'demo',label:'Sandbox connection',tone:'warning'};
  if(!c || c.status==='disconnected') return {key:'disconnected',label:'Not connected',tone:'neutral'};
  if(c.status==='requires_auth' || c.status==='consent_expired') return {key:'approval',label:'Bank approval needed',tone:'warning'};
  if(c.status==='error' || account.connection_health==='failing') return {key:'error',label:'Connection error',tone:'danger'};
  if(c.connection_method==='manual_statement_import' || c.provider_code==='manual_upload') return {key:'upload',label:'Statement upload only',tone:'info'};
  if(c.status==='active' && c.environment==='production' && ['official_bank_api','authorised_data_provider','permitted_browser_automation'].includes(c.connection_method ?? '')) return {key:'connected',label:'Connected',tone:'success'};
  return {key:'pending',label:c.status==='active'?'Active - verification needed':'Setup pending',tone:'neutral'};
}

const methods:Record<string,string>={manual_statement_import:'Statement upload',permitted_browser_automation:'Bank website',authorised_data_provider:'Banking partner',official_bank_api:'Direct bank connection',demo:'Demo'};
const bankKey=(a:Account)=>`${a.country_code}:${a.institution.name.trim().toLowerCase().replace(/\s+/g,' ')}`;

export function BankAccountsConnections() {
  const can=useAuth(s=>s.can);
  const [search,setSearch]=useState('');
  const [country,setCountry]=useState('');
  const [bank,setBank]=useState('');
  const [status,setStatus]=useState('');
  const [page,setPage]=useState(1);
  const accounts=useQuery({queryKey:['accounts'],queryFn:()=>accountsApi.list(),refetchInterval:15000});
  const countries=useQuery({queryKey:['countries'],queryFn:institutionsApi.countries});
  const names=new Map(countries.data?.map(c=>[c.code,c.name]) ?? []);
  const bankOptions=useMemo(()=>[...new Map((accounts.data ?? []).map(a=>[bankKey(a),{name:a.institution.name,country:a.country_code}])).entries()].sort((a,b)=>a[1].name.localeCompare(b[1].name)),[accounts.data]);
  const visible=(accounts.data ?? []).filter(a=>(!country || a.country_code===country) && (!bank || bankKey(a)===bank) && (!status || connectionState(a).key===status) && (!search.trim() || `${a.institution.name} ${a.nickname} ${a.account_number_masked} ${a.holder_name ?? ''}`.toLowerCase().includes(search.trim().toLowerCase())));
  visible.sort((a,b)=>a.institution.name.localeCompare(b.institution.name) || a.nickname.localeCompare(b.nickname));
  const bankCount=new Set(visible.map(bankKey)).size;
  const pageSize=20;
  const currentPage=Math.min(page,Math.max(1,Math.ceil(visible.length/pageSize)));

  const connected=visible.filter(a=>connectionState(a).key==='connected').length;
  if(accounts.isError) return <Card><ErrorState error={accounts.error} onRetry={()=>void accounts.refetch()}/></Card>;
  return <div className="space-y-4">
    <Card><CardHeader title="Bank accounts & connection status" subtitle="All your accounts in one table. Each row shows its bank, country and actual connection status." action={<Button variant="outline" loading={accounts.isFetching} onClick={()=>void accounts.refetch()}>Refresh status</Button>}/>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Search bank or account"><Input placeholder="Bank, account name or last digits" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></Field>
        <Field label="Account country"><Select value={country} onChange={e=>{setCountry(e.target.value);setBank('');setPage(1);}}><option value="">All countries</option>{[...new Set(accounts.data?.map(a=>a.country_code) ?? [])].sort().map(c=><option key={c} value={c}>{names.get(c) ?? c}</option>)}</Select></Field>
        <Field label="Account bank"><Select value={bank} onChange={e=>{setBank(e.target.value);setPage(1);}}><option value="">All your banks</option>{bankOptions.filter(([,b])=>!country || b.country===country).map(([key,b])=><option key={key} value={key}>{b.name} - {names.get(b.country) ?? b.country}</option>)}</Select></Field>
        <Field label="Account connection status"><Select value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="">All statuses</option><option value="connected">Connected</option><option value="upload">Statement upload only</option><option value="approval">Bank approval needed</option><option value="error">Connection error</option><option value="pending">Setup / verification pending</option><option value="disconnected">Not connected</option><option value="demo">Demo / sandbox</option></Select></Field>
      </div>
    </Card>
    <Notice>A statement upload account is not a live bank connection. Check the connection status and last successful sync in each account row.</Notice>
    {accounts.isLoading ? <Card><p role="status">Loading your bank accounts...</p></Card> : <>
      <div className="grid gap-3 sm:grid-cols-3"><StatCard label="Banks in this view" value={bankCount}/><StatCard label="Accounts in this view" value={visible.length}/><StatCard label="Connected live accounts" value={connected}/></div>
      {!visible.length && <Card><EmptyState title={accounts.data?.length?'No matching bank accounts':'No bank accounts added yet'} body={accounts.data?.length?'Change the country, bank, status or search filters.':'Add an account under a bank to see its connection here. Banks without accounts remain in Banks Directory.'} action={can('accounts:write') && <Link className="link" to="/accounts?add=1">Add bank account</Link>}/></Card>}
      {!!visible.length && <Card padded={false}>
          <DataTable rows={visible.slice((currentPage-1)*pageSize,currentPage*pageSize)} rowKey={a=>a.id} columns={[
            {key:'bank',header:'Bank',mobile:'meta',cell:a=><div><p className="font-medium">{a.institution.name}</p><p className="text-xs text-muted mt-1">{names.get(a.country_code) ?? a.country_code}</p></div>},
            {key:'account',header:'Account',mobile:'title',cell:a=><div><Link className="link font-medium" to={`/accounts/${a.id}`}>{a.nickname}</Link><p className="text-xs text-muted mt-1">{a.account_number_masked}</p>{a.holder_name && <p className="text-xs text-muted">{a.holder_name}</p>}</div>},
            {key:'type',header:'Type / currency',mobile:'meta',cell:a=><span className="text-sm">{a.account_type.replaceAll('_',' ')} | {a.currency}</span>},
            {key:'method',header:'Connection method',cell:a=><div className="text-sm">{methods[a.connection?.connection_method ?? ''] ?? 'Not configured'}{a.connection?.provider_name && <p className="text-xs text-muted mt-1">{a.connection.provider_name}</p>}</div>},
            {key:'status',header:'Connection status',cell:a=>{const state=connectionState(a);return <div><Badge tone={state.tone}>{state.label}</Badge>{a.connection_health==='degraded' && <p className="text-xs text-amber-600 mt-1">Last check needs attention</p>}</div>;}},
            {key:'sync',header:'Last successful sync',cell:a=><span className="text-sm">{a.last_successful_sync_at?dateTime(a.last_successful_sync_at):'No successful sync recorded'}</span>},
            {key:'automation',header:'Bank check',cell:a=>a.automation?<StatusBadge status={a.automation.status}/>:<span className="text-sm text-muted">Not scheduled</span>},
            {key:'actions',header:'Actions',cell:a=><div className="flex flex-wrap gap-3"><Link className="link text-sm" to={`/accounts/${a.id}`}>View account</Link><Link className="link text-sm" to={`/statements?account_id=${a.id}`}>Saved statements</Link>{can('connections:manage') && <Link className="link text-sm" to={`/accounts/${a.id}?connect=1`}>Manage connection</Link>}</div>},
          ]}/>
        <Pagination page={currentPage} pages={Math.ceil(visible.length/pageSize)} total={visible.length} pageSize={pageSize} onPage={setPage}/>
      </Card>}

    </>}
  </div>;
}
