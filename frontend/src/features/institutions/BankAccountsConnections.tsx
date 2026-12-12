/* featureos:table-standard-format1@1.8.2 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { FileText, KeyRound, Landmark, PlugZap, RefreshCw } from 'lucide-react';
import { accountsApi, institutionsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import type { Account } from '@/types/api';
import { Badge, Button, Card, CardHeader, Field, Initials, Input, Select, StatusBadge } from '@/components/ui/primitives';
import { MetricCard, Notice } from '@/components/ui/layout';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { ActionMenu } from '@/components/ui/Menu';
import { EmptyState, ErrorState, TableSkeleton } from '@/components/ui/States';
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
  const navigate=useNavigate();
  const can=useAuth(s=>s.can);
  const [search,setSearch]=useState('');
  const [country,setCountry]=useState('');
  const [bank,setBank]=useState('');
  const [status,setStatus]=useState('');
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(20);
  const accounts=useQuery({queryKey:['accounts'],queryFn:()=>accountsApi.list(),refetchInterval:15000});
  const countries=useQuery({queryKey:['countries'],queryFn:institutionsApi.countries});
  const names=new Map(countries.data?.map(c=>[c.code,c.name]) ?? []);
  const bankOptions=useMemo(()=>[...new Map((accounts.data ?? []).map(a=>[bankKey(a),{name:a.institution.name,country:a.country_code}])).entries()].sort((a,b)=>a[1].name.localeCompare(b[1].name)),[accounts.data]);
  const visible=(accounts.data ?? []).filter(a=>(!country || a.country_code===country) && (!bank || bankKey(a)===bank) && (!status || connectionState(a).key===status) && (!search.trim() || `${a.institution.name} ${a.nickname} ${a.account_number_masked} ${a.holder_name ?? ''}`.toLowerCase().includes(search.trim().toLowerCase())));
  visible.sort((a,b)=>a.institution.name.localeCompare(b.institution.name) || a.nickname.localeCompare(b.nickname));
  const bankCount=new Set(visible.map(bankKey)).size;
  const currentPage=Math.min(page,Math.max(1,Math.ceil(visible.length/pageSize)));

  const connected=visible.filter(a=>connectionState(a).key==='connected').length;
  if(accounts.isError) return <Card><ErrorState error={accounts.error} onRetry={()=>void accounts.refetch()}/></Card>;
  return <div className="space-y-4">
    <Card><CardHeader title="Bank accounts & connection status" subtitle="All your accounts in one table. Each row shows its bank, country and actual connection status." action={<Button variant="outline" size="sm" icon={<RefreshCw className="h-3.5 w-3.5"/>} loading={accounts.isFetching} onClick={()=>void accounts.refetch()}>Refresh status</Button>}/>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Search bank or account"><Input placeholder="Bank, account name or last digits" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></Field>
        <Field label="Account country"><Select value={country} onChange={e=>{setCountry(e.target.value);setBank('');setPage(1);}}><option value="">All countries</option>{[...new Set(accounts.data?.map(a=>a.country_code) ?? [])].sort().map(c=><option key={c} value={c}>{names.get(c) ?? c}</option>)}</Select></Field>
        <Field label="Account bank"><Select value={bank} onChange={e=>{setBank(e.target.value);setPage(1);}}><option value="">All your banks</option>{bankOptions.filter(([,b])=>!country || b.country===country).map(([key,b])=><option key={key} value={key}>{b.name} - {names.get(b.country) ?? b.country}</option>)}</Select></Field>
        <Field label="Account connection status"><Select value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="">All statuses</option><option value="connected">Connected</option><option value="upload">Statement upload only</option><option value="approval">Bank approval needed</option><option value="error">Connection error</option><option value="pending">Setup / verification pending</option><option value="disconnected">Not connected</option><option value="demo">Demo / sandbox</option></Select></Field>
      </div>
    </Card>
    <Notice>A statement upload account is not a live bank connection. Check the connection status and last successful sync in each account row.</Notice>
    {accounts.isLoading ? <Card padded={false}><p role="status" className="sr-only">Loading your bank accounts...</p><TableSkeleton/></Card> : <>
      <div className="grid gap-3 grid-cols-1 xs:grid-cols-3"><MetricCard label="Banks in this view" value={bankCount} icon={<Landmark/>}/><MetricCard label="Accounts in this view" value={visible.length}/><MetricCard label="Connected live accounts" value={connected} tone="olive"/></div>
      {!visible.length && <Card><EmptyState icon={<Landmark className="h-6 w-6"/>} title={accounts.data?.length?'No matching bank accounts':'No bank accounts added yet'} body={accounts.data?.length?'Change the country, bank, status or search filters.':'Add an account under a bank to see its connection here. Banks without accounts remain in Banks Directory.'} action={can('accounts:write') && <Link className="link" to="/accounts?add=1">Add bank account</Link>}/></Card>}
      {!!visible.length && <Card padded={false}>
          <DataTable rows={visible.slice((currentPage-1)*pageSize,currentPage*pageSize)} rowKey={a=>a.id} ariaLabel="Bank accounts and connection status" defaultHidden={['type','automation']}
            toolbar={{search:false,exportName:'bank-accounts-connections',summary:`${visible.length.toLocaleString('en-GB')} account${visible.length===1?'':'s'}`}} columns={[
            {key:'bank',header:'Bank',type:'text',mobile:'meta',pin:'left',value:a=>`${a.institution.name} ${names.get(a.country_code) ?? a.country_code}`,cell:a=><div className="flex items-center gap-2.5"><Initials name={a.institution.name} size="sm"/><div className="leading-tight"><p className="font-medium text-ink">{a.institution.name}</p><p className="text-xs text-muted">{names.get(a.country_code) ?? a.country_code}</p></div></div>},
            {key:'account',header:'Account',type:'text',mobile:'title',hideable:false,fill:true,value:a=>`${a.nickname} ${a.account_number_masked} ${a.holder_name ?? ''}`,cell:a=><div className="leading-tight min-w-0"><Link className="link font-medium" to={`/accounts/${a.id}`}>{a.nickname}</Link><p className="text-xs text-muted truncate"><span>{a.account_number_masked}</span><span> · {a.currency}</span>{a.holder_name && <span> · {a.holder_name}</span>}</p></div>},
            {key:'type',header:'Type / currency',type:'text',filterable:true,value:a=>`${a.account_type.replaceAll('_',' ')} | ${a.currency}`,cell:a=><span className="text-[13px]">{a.account_type.replaceAll('_',' ')} | {a.currency}</span>},
            {key:'method',header:'Connection method',type:'text',filterable:true,value:a=>methods[a.connection?.connection_method ?? ''] ?? 'Not configured',cell:a=><div className="text-[13px] leading-tight">{methods[a.connection?.connection_method ?? ''] ?? 'Not configured'}{a.connection?.provider_name && <p className="text-xs text-muted">{a.connection.provider_name}</p>}</div>},
            {key:'status',header:'Connection status',type:'status',filterable:true,value:a=>connectionState(a).label,cell:a=>{const state=connectionState(a);return <div><Badge tone={state.tone} dot>{state.label}</Badge>{a.connection_health==='degraded' && <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">Last check needs attention</p>}</div>;}},
            {key:'sync',header:'Last sync',label:'Last successful sync',type:'date',value:a=>a.last_successful_sync_at ?? '',cell:a=><span className="text-[13px]">{a.last_successful_sync_at?dateTime(a.last_successful_sync_at):<span className="text-muted">None yet</span>}</span>},
            {key:'automation',header:'Bank check',type:'status',value:a=>a.automation?.status ?? 'Not scheduled',cell:a=>a.automation?<StatusBadge status={a.automation.status}/>:<span className="text-[13px] text-muted">Not scheduled</span>},
            {key:'actions',header:<span className="sr-only">Actions</span>,label:'Actions',type:'actions',align:'right',hideable:false,cell:a=><div className="flex items-center justify-end gap-2 text-[13px]"><Link className="link whitespace-nowrap" to={`/accounts/${a.id}`}>View account</Link><ActionMenu label={`Actions for ${a.nickname}`} items={[
              {label:'Bank login setup',icon:<KeyRound/>,onClick:()=>navigate(`/accounts/${a.id}#bank-login`)},
              {label:'Saved statements',icon:<FileText/>,onClick:()=>navigate(`/statements?account_id=${a.id}`)},
              ...(can('connections:manage')?[{label:'Manage connection',icon:<PlugZap/>,onClick:()=>navigate(`/accounts/${a.id}?connect=1`)}]:[]),
            ]}/></div>},
          ]}/>
        <Pagination page={currentPage} pages={Math.ceil(visible.length/pageSize)} total={visible.length} pageSize={pageSize} onPage={setPage} onPageSize={n=>{setPageSize(n);setPage(1);}}/>
      </Card>}
    </>}
  </div>;
}
