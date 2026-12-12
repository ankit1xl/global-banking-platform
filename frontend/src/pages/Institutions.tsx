/* featureos:table-standard-format1@1.8.2 */
import { BankAccountsConnections } from '@/features/institutions/BankAccountsConnections';
import { ApiError, request } from '@/services/http';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, ExternalLink, ImageUp, Landmark, Plus } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Badge, Button, Card, DemoBadge, Field, Initials, Input, Select, StatusBadge, Textarea } from '@/components/ui/primitives';
import { DataTable, Pagination, TableToolbar, colName, columnValue, downloadCsv, type Column } from '@/components/ui/DataTable';
import type { MenuItem } from '@/components/ui/Menu';
import { CardsSkeleton, EmptyState } from '@/components/ui/States';
import { Modal } from '@/components/ui/Modal';
import { Notice, PageHeader, Tabs } from '@/components/ui/layout';
import { useDebounce } from '@/hooks/useDebounce';
import { errorText, useAction } from '@/hooks/useMutationToast';
import { institutionsApi } from '@/services/api';
import { useAuth } from '@/stores/auth';
import type { Institution, Provider } from '@/types/api';

function AddInstitution({ open, onClose, onAdded, initialCountry }: { open: boolean; onClose: () => void; onAdded: (country:string)=>void; initialCountry:string }) {
  const [f,setF]=useState({name:'',country_code:initialCountry || 'AE',bic:'',currencies:'',website:'',notes:''});
  const [errors,setErrors]=useState<Record<string,string>>({});
  const [logo,setLogo]=useState<File|null>(null);
  const [savedBank,setSavedBank]=useState<string|null>(null);
  const countries=useQuery({queryKey:['countries'],queryFn:institutionsApi.countries,enabled:open});
  const add=useAction(async()=>{
    let id=savedBank;
    if(!id){
      const bank=await institutionsApi.create({name:f.name.trim(),country_code:f.country_code,bic:f.bic.replace(/\s/g,'').toUpperCase() || undefined,supported_currencies:f.currencies.split(/[,;\s]+/).filter(Boolean).map(v=>v.toUpperCase()),website:f.website.trim() || undefined,notes:f.notes.trim() || undefined});
      id=bank.id;setSavedBank(id);
    }
    if(logo){const form=new FormData();form.append('file',logo);await request(`/institutions/${id}/logo`,{method:'PUT',form});}
  },{success:'Bank details saved. You can now add accounts under this bank.',invalidate:[['institutions']],onSuccess:()=>{onAdded(f.country_code);onClose();}});
  const reset=add.reset;
  useEffect(()=>{if(open){setF({name:'',country_code:initialCountry || 'AE',bic:'',currencies:'',website:'',notes:''});setErrors({});setLogo(null);setSavedBank(null);reset();}},[open,initialCountry,reset]);
  const locked=add.isPending || !!savedBank;
  const submit=(e:FormEvent)=>{
    e.preventDefault();const next:Record<string,string>={};
    if(f.name.trim().length<2)next.name='Enter the full bank name, for example HDFC Bank.';
    if(!f.country_code)next.country_code='Choose the country where this bank account is held.';
    const bic=f.bic.replace(/\s/g,'').toUpperCase();
    if(bic && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(bic))next.bic='Use 8 or 11 letters and numbers, for example HDFCINBB. Leave this empty if you do not know it.';
    if(f.currencies.split(/[,;\s]+/).filter(Boolean).some(v=>!/^[A-Z]{3}$/i.test(v)))next.currencies='Use three-letter codes separated by commas, for example INR, AED, USD.';
    if(f.website.trim()){try{const url=new URL(f.website.includes('://')?f.website.trim():`https://${f.website.trim()}`);if(url.protocol!=='https:' || !url.hostname.includes('.') || url.username || url.password)throw new Error();}catch{next.website='Enter a website such as https://www.example-bank.com, or leave it empty.';}}
    if(logo && (logo.type!=='image/png' || logo.size>1024*1024))next.logo='Choose a PNG logo smaller than 1 MB.';
    setErrors(next);if(Object.keys(next).length){document.getElementById(`i-${Object.keys(next)[0]}`)?.focus();return;}add.mutate(undefined);
  };
  const fieldError=(key:string)=>errors[key] || (add.error instanceof ApiError && Array.isArray(add.error.details) && add.error.details.some(d=>((d as {loc?:unknown[]}).loc ?? []).includes(key)) ? errorText(add.error) ?? undefined : undefined);
  return <Modal open={open} onClose={onClose} size="lg" title="Add a bank" description="Only the bank name and country are required. Add the other details if you know them. You can add savings/current accounts after saving the bank." footer={<><Button variant="outline" onClick={onClose} disabled={add.isPending}>Cancel</Button>{savedBank && <Button variant="outline" onClick={()=>{onAdded(f.country_code);onClose();}}>Finish without logo</Button>}<Button type="submit" form="add-inst" loading={add.isPending} disabled={countries.isLoading || countries.isError}>{savedBank?'Retry logo upload':'Save bank'}</Button></>}>
    <form id="add-inst" onSubmit={submit} noValidate className="space-y-4">
      {add.error && <Notice tone="danger">{savedBank?'Bank details are saved. The logo could not be uploaded; retry or finish without it.':errorText(add.error)}</Notice>}
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Bank name" htmlFor="i-name" required error={fieldError('name')} hint="For example HDFC Bank or Emirates NBD"><Input id="i-name" required maxLength={200} disabled={locked} value={f.name} aria-invalid={!!fieldError('name')} onChange={e=>{setF({...f,name:e.target.value});setErrors({...errors,name:''});}}/></Field>
        <Field label="Country" htmlFor="i-country_code" required error={fieldError('country_code')} hint="Country where you hold the account"><Select id="i-country_code" disabled={locked || countries.isLoading} value={f.country_code} onChange={e=>setF({...f,country_code:e.target.value})}>{countries.isLoading && <option>Loading countries...</option>}{countries.data?.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</Select></Field>
        <Field label="SWIFT / BIC (optional)" htmlFor="i-bic" error={fieldError('bic')} hint="8 or 11 letters/numbers, e.g. HDFCINBB. If unsure, leave empty."><Input id="i-bic" maxLength={20} disabled={locked} autoComplete="off" placeholder="e.g. HDFCINBB" value={f.bic} aria-invalid={!!fieldError('bic')} onChange={e=>{setF({...f,bic:e.target.value.toUpperCase()});setErrors({...errors,bic:''});}}/></Field>
        <Field label="Account currencies (optional)" htmlFor="i-currencies" error={fieldError('supported_currencies') || errors.currencies} hint="Separate currencies with commas, e.g. INR, AED, USD"><Input id="i-currencies" maxLength={100} disabled={locked} value={f.currencies} placeholder="e.g. INR, AED" onChange={e=>{setF({...f,currencies:e.target.value.toUpperCase()});setErrors({...errors,currencies:''});}}/></Field>
      </div>
      <Field label="Bank website (optional)" htmlFor="i-website" error={fieldError('website')} hint="Official public website. Saving it does not enable bank automation."><Input id="i-website" disabled={locked} maxLength={500} value={f.website} placeholder="https://www.example-bank.com" onChange={e=>{setF({...f,website:e.target.value});setErrors({...errors,website:''});}}/></Field>
      <Field label="Notes (optional)" htmlFor="i-notes" hint="For example branch/city or a description for your team"><Textarea id="i-notes" maxLength={1000} disabled={locked} value={f.notes} onChange={e=>setF({...f,notes:e.target.value})}/></Field>
      <Field label="Bank logo (optional)" htmlFor="i-logo" error={errors.logo} hint="PNG, up to 1 MB. The 14 listed UAE banks already have built-in logos."><Input id="i-logo" type="file" accept="image/png" disabled={add.isPending} onChange={e=>{setLogo(e.target.files?.[0] ?? null);setErrors({...errors,logo:''});}}/></Field>
      {countries.isError && <Notice tone="danger">Countries could not load. <Button type="button" variant="outline" onClick={()=>void countries.refetch()}>Try again</Button></Notice>}
      <p className="text-xs text-muted">Account numbers, account balances and bank login settings are added separately under Add bank account.</p>
    </form>
  </Modal>;
}


const providerGuide:Record<string,{title:string;description:string;next:string}>={
  manual_upload:{title:'Upload a bank statement',description:'Download a PDF, CSV or Excel statement from your bank and upload it here. Works without a live bank connection.',next:'Add an account, then upload its statement.'},
  browser_automation:{title:'Use your bank website',description:'A saved bank profile opens the official login page. Complete QR, OTP or password approval there.',next:'Choose your bank to check whether a saved login and statement workflow is available.'},
  india_account_aggregator:{title:'Connect an Indian bank',description:'An approved banking partner shares account data after you give consent. This is an optional alternative to statement upload.',next:'Your platform administrator must enable the banking partner first. Then approve the connection with your bank.'},
  gocardless_bad:{title:'Connect through a banking partner',description:'Choose a supported bank and approve secure access on the official bank screen.',next:'Your platform administrator enables this service. Bank coverage depends on the selected country.'},
  plaid:{title:'Connect through Plaid',description:'An optional banking partner lets you choose your bank and approve account access.',next:'Your platform administrator must configure this service before accounts can connect.'},
};
function ProviderCard({ p }: { p: Provider }) {
  const can=useAuth(s=>s.can);
  const [country,setCountry]=useState(p.countries.find(c=>c!=='*') ?? 'GB');
  const sync=useAction(()=>institutionsApi.sync(p.code,country),{success:r=>`${r.fetched} banks returned; ${r.created} added`,invalidate:[['institutions']]});
  const guide=providerGuide[p.code] ?? {title:p.name,description:'An optional service for connecting supported bank accounts.',next:'Choose a bank to see its available connection methods.'};
  return <Card className="flex flex-col gap-4"><div className="flex items-start justify-between gap-3"><h3 className="text-[15px] font-semibold text-ink">{guide.title}</h3><Badge tone={p.configured?'success':'neutral'} dot>{p.code==='manual_upload'?'Ready to use':p.configured?'Service configured':'Administrator setup needed'}</Badge></div><p className="text-[13px] text-muted leading-relaxed">{guide.description}</p><div className="rounded-lg border border-line bg-surface-2 p-3 text-[13px]"><p className="font-medium text-ink">What to do</p><p className="mt-1 text-muted">{guide.next}</p></div><Link className="link text-[13px]" to={`/accounts?add=1${country?`&country=${country}`:''}`}>Choose bank & add account</Link><details className="text-xs text-muted mt-auto"><summary className="cursor-pointer hover:text-ink">Technical details for administrators</summary><div className="mt-3 space-y-2"><p>{p.name} | {p.integration_status.replaceAll('_',' ')}</p><p>Countries: {p.countries[0]==='*'?'Worldwide statement upload':p.countries.join(', ')}</p><p>{p.notes}</p>{can('connections:manage') && p.capabilities.includes('institutions') && <div className="space-y-2"><Field label="Provider directory country code"><Input value={country} maxLength={2} onChange={e=>setCountry(e.target.value.toUpperCase())}/></Field><Button variant="outline" size="sm" disabled={!p.configured || country.length!==2} loading={sync.isPending} onClick={()=>sync.mutate(undefined)}>Refresh provider bank directory</Button>{sync.error && <p className="text-danger-600">{errorText(sync.error)}</p>}</div>}{p.documentation_url && <a className="link" href={p.documentation_url} target="_blank" rel="noopener noreferrer">Provider setup documentation</a>}</div></details></Card>;
}

export default function Institutions() {
  const [params,setParams]=useSearchParams();
  const navigate=useNavigate();
  const [hidden,setHidden]=useState<Set<string>>(()=>new Set(['ccy']));
  const requestedTab=params.get('tab');
  const tab:'institutions'|'providers'|'accounts'=requestedTab==='providers' || requestedTab==='accounts'?requestedTab:'institutions';
  const setTab=(value:typeof tab)=>{const next=new URLSearchParams(params);next.set('tab',value);setParams(next);};
  const [country, setCountry] = useState('AE');
  const [availability,setAvailability]=useState('');
  const [method,setMethod]=useState('');
  const [currency,setCurrency]=useState('');
  const [hasAccounts,setHasAccounts]=useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [add, setAdd] = useState(false);
  const can = useAuth((s) => s.can);
  const dq = useDebounce(q);
  const countries = useQuery({ queryKey: ['countries'], queryFn: institutionsApi.countries });
  const list = useQuery({ queryKey: ['institutions', country, dq, page, availability, method, currency, hasAccounts], queryFn: () => institutionsApi.list({ country, q: dq, page, page_size: 25, availability, method, currency, has_accounts:hasAccounts || undefined }) });
  const providers = useQuery({ queryKey: ['providers'], queryFn: institutionsApi.providers, enabled: tab === 'providers' });

  const logoInput = useRef<HTMLInputElement>(null);
  const [logoFor, setLogoFor] = useState<string | null>(null);
  const uploadLogo = useAction((file: File) => { const form = new FormData(); form.append('file', file); return request(`/institutions/${logoFor}/logo`, { method: 'PUT', form }); },
    { success: 'Bank logo saved for your organisation alert emails', invalidate: [['institutions']] });

  const cols: Column<Institution>[] = [
    { key: 'name', header: 'Bank', type: 'text', mobile: 'title', hideable: false, pin: 'left', fill: true, value: (i) => `${i.name} ${i.bic ?? ''}`, cell: (i) => <div className="flex items-center gap-3 min-w-0">
      {i.logo_url ? <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-inset ring-line"><img src={i.logo_url} alt={`${i.name} logo`} className="h-6 w-6 object-contain"/></span> : <Initials name={i.name} size="sm" />}
      <div className="min-w-0 leading-tight"><div className="flex items-center gap-2"><span className="font-medium text-ink truncate" title={i.notes ? `${i.name} — ${i.notes}` : i.name}>{i.name}</span><DemoBadge show={i.is_demo} /></div>
        <div className="text-[12px] text-muted truncate">{i.bic ?? 'No BIC'}{i.is_custom ? ' · custom' : ''}{i.website ? <> · <a className="link" href={i.website} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>Website</a></> : null}</div></div></div> },
    { key: 'country', header: 'Country', type: 'badge', mobile: 'meta', filterable: true, value: (i) => i.country_code, cell: (i) => <Badge>{i.country_code}</Badge> },
    { key: 'provider', header: 'Connection method', type: 'text', filterable: true, value: (i) => i.provider.name, cell: (i) => <div className="leading-tight">
      <div className="text-ink" title={i.provider.code === 'manual_upload' ? 'Upload an export from your bank to import data' : undefined}>{i.provider.name}</div><div className="mt-1"><StatusBadge status={i.provider.integration_status} /></div></div> },
    { key: 'actual', header: 'Connection availability', type: 'status', filterable: true, value: (i) => i.connection_status ?? 'Not verified', cell: (i) => { const methods = i.connection_methods?.filter((m)=>m.available).map((m)=>m.label).join(' · '); return <Badge title={methods || undefined}>{i.connection_status ?? 'Not verified'}</Badge>; } },
    { key: 'caps', header: 'Data available', type: 'badge', value: (i) => [i.supports_balances && 'Balances', i.supports_transactions && 'Transactions', i.supports_statements && 'Statements'].filter(Boolean).join(', '), cell: (i) => { const caps = [i.supports_balances && 'Balances', i.supports_transactions && 'Transactions', i.supports_statements && 'Statements'].filter(Boolean) as string[]; return caps.length ? <span className="block max-w-[180px] truncate text-[12.5px] text-ink" title={caps.join(', ')}>{caps.join(' · ')}</span> : <span className="text-muted">—</span>; } },
    { key: 'ccy', header: 'Currencies', type: 'text', value: (i) => i.supported_currencies.join(', ') || '—', cell: (i) => <span className="max-w-[160px] truncate block" title={i.supported_currencies.join(', ')}>{i.supported_currencies.join(', ') || '—'}</span> },
    { key: 'accounts', header: 'Accounts', label: 'Your accounts', type: 'number', align: 'right', value: (i) => i.account_count ?? 0, cell: (i) => <span className="num">{i.account_count ?? 0}</span> },
  ];
  const rowActions = can('accounts:write') ? (i: Institution): MenuItem[] => [
    { label: 'Add bank account', icon: <Plus />, onClick: () => navigate(`/accounts?add=1&country=${i.country_code}&institution_id=${i.id}`) },
    ...(i.external_id?.startsWith('directory:AE:') ? [] : [{ label: 'Upload email logo (PNG)', icon: <ImageUp />, hint: 'Shown in alert emails for this bank', onClick: () => { setLogoFor(i.id); logoInput.current?.click(); } }]),
    ...(i.website ? [{ label: 'Open bank website', icon: <ExternalLink />, onClick: () => window.open(i.website!, '_blank', 'noopener,noreferrer') }] : []),
  ] : undefined;

  return (
    <>
      <PageHeader title="Banks & Connections"
        subtitle="Choose your bank and understand how your financial data can be accessed."
        actions={can('accounts:write') && <><Button variant="outline" onClick={() => navigate('/accounts?add=1')}>Add bank account</Button><Button icon={<Plus className="h-4 w-4" />} onClick={() => setAdd(true)}>Add bank</Button></>} />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'institutions', label: 'Banks Directory', count: list.data?.total },
        { value: 'accounts', label: 'Bank accounts & connection status' }, { value: 'providers', label: 'Connection Providers' }]} /></div>
      {tab === 'institutions' ? (
        <Card padded={false}>
          <TableToolbar columns={cols} hiddenColumns={hidden} onHiddenColumns={setHidden}
            search={q} onSearch={(v) => { setQ(v); setPage(1); }} searchPlaceholder="Search institutions"
            summary={list.data ? `${list.data.total} banks` : undefined}
            filterCount={[currency, hasAccounts].filter(Boolean).length} onClearFilters={()=>{setCurrency('');setHasAccounts('');setPage(1);}}
            actions={<Button variant="outline" size="sm" icon={<Download className="h-3.5 w-3.5" />} disabled={!list.data?.items.length} aria-label="Export CSV"
              onClick={() => { const exportable = cols.filter((c) => c.type !== 'actions' && !hidden.has(c.key)); downloadCsv('banks', exportable.map(colName), (list.data?.items ?? []).map((i) => exportable.map((c) => columnValue(c, i)))); }}>Export</Button>}
            filters={<>
              <Select aria-label="Country" className="w-auto sm:w-48" value={country} onChange={(e) => { setCountry(e.target.value); setPage(1); }}>
                <option value="">All countries</option>{countries.data?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
              </Select>
              <Select aria-label="Connection availability" className="w-auto sm:w-44" value={availability} onChange={(e)=>{setAvailability(e.target.value);setPage(1);}}><option value="">All availability</option>{['Available','Configured','Pending Verification','Manual Statements','Planned','Unavailable'].map((s)=><option key={s}>{s}</option>)}</Select>
              <Select aria-label="Connection method filter" className="w-auto sm:w-48" value={method} onChange={(e)=>{setMethod(e.target.value);setPage(1);}}><option value="">All methods</option><option value="manual_statement_import">Statement upload</option><option value="permitted_browser_automation">Bank portal automation</option><option value="authorised_data_provider">Authorised data provider</option><option value="official_bank_api">Official bank API</option></Select>
            </>}
            advanced={<div className="grid gap-3 sm:grid-cols-2"><Field label="Supported currency"><Input maxLength={3} value={currency} placeholder="All currencies, e.g. INR" onChange={e=>{setCurrency(e.target.value.replace(/[^a-z]/gi,'').toUpperCase());setPage(1);}} /></Field><Field label="Accounts added"><Select value={hasAccounts} onChange={e=>{setHasAccounts(e.target.value);setPage(1);}}><option value="">All banks</option><option value="true">With saved accounts</option><option value="false">No accounts added yet</option></Select></Field><div className="flex items-end"><Button variant="outline" onClick={()=>{setCountry('');setQ('');setAvailability('');setMethod('');setCurrency('');setHasAccounts('');setPage(1);}}>Clear filters</Button></div></div>} />
          <input ref={logoInput} type="file" accept="image/png" className="sr-only" tabIndex={-1} aria-label="Upload bank email logo" onChange={(e) => { const file = e.target.files?.[0]; if (file && logoFor) uploadLogo.mutate(file); e.target.value = ''; }} />
          <DataTable columns={cols} hiddenColumns={hidden} rows={list.data?.items} rowKey={(i) => i.id} loading={list.isLoading} error={list.error} onRetry={() => void list.refetch()} ariaLabel="Banks directory" rowActions={rowActions}
            empty={<EmptyState icon={<Landmark className="h-6 w-6" />} title="No institutions found" body="Add any bank as a statement-upload institution." action={can('accounts:write') && <Button variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setAdd(true)}>Add bank</Button>} />} />
          {list.data && <Pagination page={page} pages={list.data.pages} total={list.data.total} pageSize={25} onPage={setPage} />}
        </Card>
      ) : tab === 'accounts' ? <BankAccountsConnections/> : (
        <>
          <div className="mb-4"><Notice tone="info" title="How bank connections work">
            First choose your country and bank. The app shows the methods that bank can use: statement upload, a saved bank login page, or an optional banking partner. Technical partner setup is handled once by your administrator. You approve your own bank login.
          </Notice></div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {providers.data?.map((p) => <ProviderCard key={p.id} p={p} />)}
          </div>
        </>
      )}
      <AddInstitution initialCountry={country} open={add} onClose={() => setAdd(false)} onAdded={country=>{setCountry(country);setQ('');setPage(1);}} />
      {tab === 'providers' && !providers.data && <div className="mt-4"><CardsSkeleton n={3} /></div>}
    </>
  );
}
