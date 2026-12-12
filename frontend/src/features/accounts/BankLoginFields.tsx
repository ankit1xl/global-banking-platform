import { Badge, Card, CardHeader, Field, Input, Select } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import type { BankLoginBank, BankLoginDraft } from './bankLoginTypes';

export function BankLoginFields({bank,value,onChange,savedFields=[],disabled=false}:{bank:BankLoginBank;value:BankLoginDraft;onChange:(v:BankLoginDraft)=>void;savedFields?:string[];disabled?:boolean}) {
  const portal=bank.portals.find(p=>p.id===value.portal_id)??bank.portals[0];
  const reusable=value.method!=='qr'&&value.method!=='app';
  return <Card><CardHeader title={`${bank.name} - bank login`} subtitle="Choose your bank's Personal, Business or Corporate portal." />
    <div className="grid gap-3 sm:grid-cols-2"><Field label="Bank login portal"><Select disabled={disabled} value={portal.id} onChange={e=>{const p=bank.portals.find(p=>p.id===e.target.value)!;onChange({portal_id:p.id,method:p.methods[0].id,fields:{},save_password:false});}}>{bank.portals.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
    <Field label="Bank-specific login method"><Select disabled={disabled} value={value.method} onChange={e=>onChange({...value,method:e.target.value,fields:{},save_password:false})}>{portal.methods.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</Select></Field></div>
    <p className="mt-3 text-[13px] text-muted leading-relaxed">{portal.notes}</p>
    {reusable && <div className="mt-4 grid gap-3 sm:grid-cols-2">{portal.fields.filter(f=>f.kind!=='bank_only').map(f=><Field key={`${portal.id}:${f.key}`} label={f.label} required={f.required} hint={savedFields.includes(f.key)?'Saved encrypted. Leave blank to keep it for the same login identity.':f.kind==='password'?'Optional. Your consent is required to save this password.':undefined}><Input disabled={disabled} type={f.kind==='password'?'password':f.kind==='email'?'email':'text'} autoComplete={f.kind==='password'?'new-password':'off'} maxLength={f.max_length} value={value.fields[f.key]??''} onChange={e=>onChange({...value,fields:{...value.fields,[f.key]:e.target.value}})} /></Field>)}</div>}
    {reusable && portal.fields.some(f=>f.kind==='password') && <label className="mt-3 flex gap-2.5 items-center text-sm"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" disabled={disabled} checked={value.save_password} onChange={e=>onChange({...value,save_password:e.target.checked})}/>Save this bank password encrypted for this account</label>}
    <div className="mt-3 flex flex-wrap gap-2">{portal.fields.filter(f=>f.kind==='bank_only').map(f=><Badge key={f.key}>{f.label}</Badge>)}</div>
    <div className="mt-4"><Notice title="Bank setup status">Login requirements checked against official guides on {portal.checked_on}. Automatic form submission and statement collection still require a verified bank adapter. OTPs, token codes and app PINs are never saved.</Notice></div>
    <div className="mt-3 flex flex-wrap gap-3 text-sm"><a className="link" href={portal.login_url} target="_blank" rel="noopener noreferrer">{portal.kind==='mobile_app'?'Official app information':portal.entry_kind==='official_landing'?'Official bank login page / guide':'Official bank login'}</a><details><summary className="cursor-pointer text-muted hover:text-ink">Official sources</summary>{portal.sources.map((url,i)=><a key={url} className="link mt-2 block break-all" href={url} target="_blank" rel="noopener noreferrer">Bank guide {i+1}</a>)}</details></div>
  </Card>;
}
