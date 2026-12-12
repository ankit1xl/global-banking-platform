import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { request } from '@/services/http';
import { useAction, errorText } from '@/hooks/useMutationToast';
import { useAuth } from '@/stores/auth';
import type { Account } from '@/types/api';
import { BankLoginFields } from './BankLoginFields';
import { loginDraft, type BankLoginDraft, type BankLoginStatus } from './bankLoginTypes';

export function BankSpecificLogin({account}:{account:Account}) {
  const q=useQuery({queryKey:['bank-login',account.id],queryFn:()=>request<BankLoginStatus>(`/accounts/${account.id}/bank-login`),enabled:!account.is_demo&&account.country_code==='AE'});
  const [draft,setDraft]=useState<BankLoginDraft|null>(null);
  const can=useAuth(s=>s.can);
  const bank=q.data?.bank;
  const base=bank?loginDraft(bank):null;
  const value=draft??(base?{...base,portal_id:q.data?.portal_id??base.portal_id,method:q.data?.method??base.method}:null);
  const invalidations=[['bank-login',account.id],['bank-browser',account.id],['account',account.id],['accounts']];
  const save=useAction(()=>request(`/accounts/${account.id}/bank-login`,{method:'PUT',body:value}),{invalidate:invalidations,success:'Bank login setup saved encrypted for this account',onSuccess:()=>setDraft(null)});
  const forget=useAction(()=>request(`/accounts/${account.id}/bank-login`,{method:'DELETE'}),{invalidate:invalidations,success:'Bank login setup removed',onSuccess:()=>setDraft(null)});
  const open=useAction(()=>request(`/accounts/${account.id}/bank-login/open`,{method:'POST'}),{invalidate:[['jobs'],['automation'],...invalidations],success:'Official bank window queued. Complete bank authentication in that window.'});
  if(!bank||!value)return null;
  const portal=bank.portals.find(p=>p.id===value.portal_id);
  return <section id="bank-login" className="mb-4 space-y-3" aria-label="Bank-specific login setup"><BankLoginFields bank={bank} value={value} onChange={setDraft} savedFields={value.portal_id===q.data?.portal_id&&value.method===q.data.method?q.data.saved_fields:[]} disabled={!can('connections:manage')}/>
    {can('connections:manage')&&<div className="flex flex-wrap gap-2 pt-1"><Button loading={save.isPending} onClick={()=>save.mutate(undefined)}>Save bank login setup</Button><Button variant="outline" loading={open.isPending} disabled={!q.data?.portal_id||!!draft||portal?.kind!=='web'} onClick={()=>open.mutate(undefined)}>Open selected bank login</Button>{q.data?.portal_id&&<Button variant="ghost" loading={forget.isPending} onClick={()=>forget.mutate(undefined)}>Forget bank login setup</Button>}</div>}
    {!!draft&&<p className="text-xs text-muted">Save your selection before opening the bank window. Switching portal or login method clears unsaved credentials.</p>}
    {(q.error||save.error||forget.error||open.error)&&<Notice tone="danger">{errorText(q.error||save.error||forget.error||open.error)}</Notice>}
  </section>;
}
