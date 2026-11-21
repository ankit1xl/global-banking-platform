import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, CardHeader, Select } from '@/components/ui/primitives';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { request } from '@/services/http';
import { dateTime } from '@/utils/format';
import { Money } from '@/components/Money';
import type { Page } from '@/types/api';

type Delivery={id:string;account_id:string;account_name:string;status:string;job_status:string;attempts:number;max_attempts:number;created_at:string;finished_at:string|null;balance_as_of:string|null;recipient_count:number|null;error:string|null;skipped:string|null};
type Configuration={account_id:string;account_name:string;account_number_masked:string;configured:boolean;source:string;email_enabled:boolean;recipient_count:number;target:string|null;currency:string};
type Activity=Page<Delivery>&{counts:Record<string,number>;accounts:Configuration[];basis:string};
const labels:Record<string,string>={accepted:'SMTP accepted',failed:'Failed',pending:'Pending / retrying',skipped:'Skipped',cancelled:'Cancelled'};
export function MailActivity(){
 const [account,setAccount]=useState('');const [status,setStatus]=useState('');const [page,setPage]=useState(1);
 useEffect(()=>{if(window.location.hash==='#mail-activity')document.getElementById('mail-activity')?.scrollIntoView({block:'start'});},[]);
 const q=useQuery({queryKey:['mail-activity',account,status,page],queryFn:()=>request<Activity>('/mail-activity',{query:{account_id:account,status,page,page_size:10}}),refetchInterval:10000});
 return <section id="mail-activity" className="mt-5 space-y-4">
  <Card><CardHeader title="Balance email delivery" subtitle="SMTP setup and actual delivery jobs, separated from general audit events." action={<Button size="sm" variant="outline" onClick={()=>q.refetch()}>Refresh email status</Button>} />
   {q.isError?<ErrorState error={q.error} onRetry={()=>q.refetch()} />:<>
    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">{Object.entries(labels).map(([key,label])=><button key={key} onClick={()=>{setStatus(status===key?'':key);setPage(1);}} className={`rounded-xl border p-3 text-left ${status===key?'border-brand-500 bg-brand-50 dark:bg-brand-900/20':'border-line bg-surface-2'}`}><span className="block text-xs text-muted">{label}</span><span className="mt-1 block text-2xl font-semibold num">{q.data?.counts[key]??'...'}</span></button>)}</div>
    <p className="mt-3 text-xs text-muted">All recorded jobs for the selected account. SMTP acceptance is not confirmation of inbox delivery. Saved configuration alone never counts as an email sent.</p>
   </>}
  </Card>
  <Card padded={false}><div className="p-4 flex flex-wrap gap-3 items-center"><h3 className="font-medium mr-auto">Account email setup</h3><Select className="w-full sm:w-64" aria-label="Email account" value={account} onChange={e=>{setAccount(e.target.value);setPage(1);}}><option value="">All accounts</option>{q.data?.accounts.map(a=><option key={a.account_id} value={a.account_id}>{a.account_name}</option>)}</Select>{account&&<Button size="sm" variant="ghost" onClick={()=>setAccount('')}>Show all accounts</Button>}</div>
   <DataTable rows={q.data?.accounts} loading={q.isLoading} rowKey={a=>a.account_id} empty={<EmptyState title="No real bank accounts" />} columns={[
    {key:'account',header:'Account',mobile:'title',cell:a=><div>{a.account_name}<p className="text-xs text-muted">{a.account_number_masked}</p></div>},
    {key:'smtp',header:'SMTP',cell:a=><Badge tone={a.configured?'success':'warning'}>{a.configured?`Configured - ${a.source}`:'Setup needed'}</Badge>},
    {key:'alerts',header:'Alerts',cell:a=><span>{a.email_enabled?'Enabled':'Disabled'} - {a.recipient_count} recipient(s)</span>},
    {key:'target',header:'Balance target',cell:a=><Money value={a.target} currency={a.currency} />},
    {key:'setup',header:'Settings',cell:a=><Link className="link" to={`/accounts/${a.account_id}#smtp`}>Set up SMTP &amp; recipients</Link>},
   ]} />
  </Card>
  <Card padded={false}><div className="p-4 flex flex-wrap gap-3 items-center"><h3 className="font-medium mr-auto">Email history</h3><Select className="w-full sm:w-64" aria-label="Email delivery status" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="">All outcomes</option>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</Select></div>
    <DataTable rows={q.data?.items} loading={q.isLoading} error={q.error} rowKey={j=>j.id} empty={<EmptyState title="No email jobs in this view" body="Messages appear after a verified balance check with account email alerts enabled." />} columns={[
     {key:'account',header:'Account',mobile:'title',cell:j=><Link className="link" to={`/accounts/${j.account_id}`}>{j.account_name}</Link>},
     {key:'status',header:'Delivery',mobile:'meta',cell:j=><Badge tone={j.status==='accepted'?'success':j.status==='failed'?'danger':'neutral'}>{labels[j.status]??j.status}</Badge>},
     {key:'time',header:'Created / finished',cell:j=><div className="text-xs">{dateTime(j.created_at)}<p className="text-muted">{dateTime(j.finished_at)}</p></div>},
     {key:'attempts',header:'Attempts',cell:j=>`${j.attempts}/${j.max_attempts}`},
     {key:'detail',header:'Result / error',cell:j=><div className="max-w-sm text-xs">{j.error??j.skipped??(j.status==='accepted'?`Accepted for ${j.recipient_count??0} recipient(s)`:'Waiting for processing')}<p className="text-muted">Balance as of {dateTime(j.balance_as_of)}</p></div>},
     {key:'job',header:'Inspect',cell:j=><Link className="link" to={`/automation?job=${j.id}`}>Job details</Link>},
    ]} />
    {q.data&&<Pagination page={page} pages={q.data.pages} total={q.data.total} pageSize={10} onPage={setPage} />}
  </Card>
 </section>;
}
