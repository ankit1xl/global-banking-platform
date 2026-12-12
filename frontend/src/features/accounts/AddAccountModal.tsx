import { BankLoginFields } from './BankLoginFields';
import { BankSpecificLogin } from './BankSpecificLogin';
import { loginDraft, matchLoginBank, type BankLoginBank, type BankLoginDraft } from './bankLoginTypes';
import { request } from '@/services/http';
import { BrowserBankConnection } from '@/features/accounts/BrowserBankConnection';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Badge, Card, CardHeader, Button, Field, Input, Select, Toggle } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/layout';
import { TableSkeleton } from '@/components/ui/States';
import { MethodCard } from '@/features/accounts/ConnectionSetupModal';
import { errorText } from '@/hooks/useMutationToast';
import { useDebounce } from '@/hooks/useDebounce';
import { accountsApi, browserBankingApi, institutionsApi, type AccountInput } from '@/services/api';
import { useQueryClient } from '@tanstack/react-query';
import type { Account, Institution } from '@/types/api';

const TYPES = ['savings', 'current', 'deposit', 'credit_card', 'loan', 'escrow', 'other'];
const OTHER = '__other__';

/**
 * Add bank account — country → bank → genuinely supported connection methods → details → automation.
 * After creation the user is taken to the account to authorise the connection.
 */
export function AddAccountModal({ open, onClose, onCreated, initialCountry = '', initialInstitution = '' }: { open: boolean; onClose: () => void;
  onCreated?: (a: Account) => void; initialCountry?: string; initialInstitution?: string }) {
  const qc = useQueryClient();
  const [step, setStep] = useState(1);
  const [created, setCreated] = useState<Account | null>(null);
  const [country, setCountry] = useState('');
  const [instId, setInstId] = useState('');
  const [otherName, setOtherName] = useState('');
  const [profileChoice,setProfileChoice]=useState('');
  const [catalogDraft,setCatalogDraft]=useState<BankLoginDraft|null>(null);
  const [loginMode,setLoginMode]=useState<'password'|'qr'>('password');
  const [loginId,setLoginId]=useState('');
  const [loginPassword,setLoginPassword]=useState('');
  const [passwordConsent,setPasswordConsent]=useState(false);
  const [loginPending,setLoginPending]=useState(false);
  const [loginSaved,setLoginSaved]=useState(false);
  const existing=useQuery({queryKey:['accounts'],queryFn:()=>accountsApi.list(),enabled:open});
  const [provider, setProvider] = useState<string | null>(null);
  const [scheduleMode, setScheduleMode] = useState<'org' | 'custom'>('org');
  const [f, setF] = useState<AccountInput>({ institution_id: '', nickname: '', currency: '', account_type: 'savings',
    automation_enabled: true, statement_period: 'monthly' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const countries = useQuery({ queryKey: ['countries'], queryFn: institutionsApi.countries, enabled: open });
  const insts = useQuery({ queryKey: ['institutions', 'pick', country], enabled: open && !!country,
    queryFn: () => institutionsApi.list({ country, page_size: 200 }) });
  const browserProfiles = useQuery({ queryKey: ['browser-bank-directory', country], enabled: open && !!country,
    queryFn: () => browserBankingApi.profiles({ country }) });
  const inst = useMemo(() => insts.data?.items.find((i) => i.id === instId), [insts.data, instId]);
  const bankOptions=useMemo(()=>{
    const grouped=new Map<string,Institution[]>();
    for(const item of insts.data?.items ?? []) { const key=item.name.trim().toLocaleLowerCase().replace(/\s+/g,' '); grouped.set(key,[...(grouped.get(key) ?? []),item]); }
    return [...grouped.values()].map(items=>({bank:items.find(i=>i.id===instId) ?? [...items].sort((a,b)=>(b.account_count ?? 0)-(a.account_count ?? 0))[0],ids:items.map(i=>i.id)}));
  },[insts.data,instId]);
  const selectedGroup=bankOptions.find(g=>g.ids.includes(instId));
  const bankAccounts=existing.data?.filter(a=>a.country_code===country && selectedGroup?.ids.includes(a.institution.id)) ?? [];
  const savedProfile=country==='AE'?undefined:browserProfiles.data?.find(p=>p.key===profileChoice || p.name.trim().toLowerCase()===inst?.name.trim().toLowerCase());
  const loginCatalog=useQuery({queryKey:['bank-login-catalog',country],queryFn:()=>request<BankLoginBank[]>('/banks/login-catalog',{query:{country}}),enabled:open&&country==='AE'});
  const catalogBank=matchLoginBank(loginCatalog.data,inst?.name??otherName,inst?.external_id);
  useEffect(()=>setCatalogDraft(null),[catalogBank?.code]);
  const catalogValue=catalogDraft??(catalogBank?loginDraft(catalogBank):null);
  useEffect(()=>{setLoginId('');setLoginPassword('');setPasswordConsent(false);setLoginMode('password');setLoginPending(false);setLoginSaved(false);setCatalogDraft(null);},[country,instId,profileChoice,open]);
  const countryName=countries.data?.find(c=>c.code===country)?.name ?? country;
  const bankName = useDebounce(instId === OTHER ? otherName.trim() : '');
  const methods = useQuery({
    queryKey: ['bank-methods', country, instId, bankName], enabled: open && !!country && (!!inst || bankName.length >= 2),
    queryFn: () => institutionsApi.connectionMethods({ country, institution_id: inst?.id, bank_name: inst ? undefined : bankName }) });

  useEffect(() => { if (open) { setStep(initialInstitution ? 3 : initialCountry ? 2 : 1); setCreated(null); setCountry(initialCountry); setInstId(initialInstitution); } }, [open, initialCountry, initialInstitution]);
  useEffect(() => {
    if (!open) {
      setCountry(''); setInstId(''); setProfileChoice(''); setOtherName(''); setProvider(null); setErr(null); setScheduleMode('org');
      setF({ institution_id: '', nickname: '', currency: '', account_type: 'savings', automation_enabled: true, statement_period: 'monthly' });
    }
  }, [open]);
  useEffect(() => {
    const c = countries.data?.find((x) => x.code === country);
    if (c) setF((x) => ({ ...x, currency: inst?.supported_currencies[0] ?? c.default_currency }));
  }, [country, inst, countries.data]);
  useEffect(() => {
    const opts = methods.data ?? [];
    const best = opts.find((m) => m.recommended && m.available)
      ?? opts.find((m) => m.available && m.provider_code);
    setProvider(best?.provider_code ?? null);
  }, [methods.data]);

  const chosen = methods.data?.find((m) => m.provider_code === provider);

  const saveEnteredLogin = async (account: Account) => {
    if (catalogBank && catalogValue) {
      await request(`/accounts/${account.id}/bank-login`,{method:'PUT',body:catalogValue});
      setCatalogDraft(null);setLoginPending(false);setLoginSaved(true);
      [['bank-login',account.id],['bank-browser',account.id],['account',account.id],['accounts']].forEach(queryKey=>qc.invalidateQueries({queryKey}));
      return;
    }
    if (!savedProfile) return;
    if (loginMode==='password' && loginId.trim()) {
      await browserBankingApi.saveLogin(account.id,{profile_key:savedProfile.key,customer_id:loginId.trim(),...(loginPassword?{password:loginPassword,save_password:passwordConsent}:{})});
    }
    await request(`/accounts/${account.id}/monitoring`,{method:'PUT',body:{bank_login_method:loginMode}});
    setLoginPassword('');setLoginId('');setPasswordConsent(false);setLoginPending(false);setLoginSaved(true);
    [['bank-browser',account.id],['monitoring',account.id],['account',account.id],['accounts']].forEach(queryKey=>qc.invalidateQueries({queryKey}));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!country) return setErr('Choose a country');
    if (!inst && !(instId === OTHER && otherName.trim().length >= 2)) return setErr('Choose your bank');
    if (!f.nickname.trim()) return setErr('Enter an account display name');
    if (!/^[A-Z]{3}$/.test(f.currency)) return setErr('Enter a 3-letter currency code');
    if (!provider) return setErr('Choose a connection method');
    if (catalogValue && Object.entries(catalogValue.fields).some(([key,value])=>value && catalogBank?.portals.find(p=>p.id===catalogValue.portal_id)?.fields.find(f=>f.key===key)?.kind==='password') && !catalogValue.save_password) return setErr('Confirm encrypted password saving before creating the account.');
    if (loginMode==='password' && loginPassword && !loginId.trim()) return setErr('Enter your bank Customer ID / User ID.');
    if (loginMode==='password' && loginPassword && !passwordConsent) return setErr('Tick the permission to save your bank password encrypted.');
    if (scheduleMode === 'custom' && !f.sync_schedule?.trim()) return setErr('Enter a cron schedule or use the organisation schedule');
    setErr(null);
    setBusy(true);
    try {
      let institutionId = inst?.id;
      if (!institutionId) {
        const created = await institutionsApi.create({ name: otherName.trim(), country_code: country });
        institutionId = created.id;
      }
      const acc = await accountsApi.create({
        ...f, institution_id: institutionId, country_code: country, connection_provider: provider,
        account_number: f.account_number?.trim() || undefined, holder_name: f.holder_name?.trim() || undefined,
        low_balance_threshold: f.low_balance_threshold || undefined,
        demo_scenario: inst?.is_demo ? f.demo_scenario : undefined,
        sync_schedule: scheduleMode === 'custom' ? f.sync_schedule?.trim() : undefined,
        timezone: scheduleMode === 'custom' ? f.timezone || undefined : undefined,
      });
      ['accounts', 'automation', 'analytics', 'institutions'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      setCreated(acc);
      setStep(6);
      if (catalogBank || (savedProfile && (loginMode==='qr' || loginId.trim()))) {
        setLoginPending(true);
        try { await saveEnteredLogin(acc); }
        catch (error) { setErr(`Account created. Bank login was not saved: ${errorText(error)}. Retry below or use the account login settings.`); }
      }
    } catch (ex) {
      setErr(errorText(ex));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} size="lg" title="Add bank account"
      description="Choose your bank and account. Select the bank, enter its login details below, then create your account."
      footer={<><Button variant="outline" onClick={onClose}>{created ? 'Close' : 'Cancel'}</Button>
        {step > 1 && step < 6 && <Button variant="outline" onClick={() => setStep(step-1)}>Back</Button>}
        {step < 5 && <Button onClick={() => {
          if (step === 1 && !country) return setErr('Choose a country');
          if (step === 2 && !inst && !(instId === OTHER && otherName.trim().length >= 2)) return setErr('Choose a bank');
          if (step === 3 && (!f.nickname.trim() || !/^[A-Z]{3}$/.test(f.currency))) return setErr('Enter an account name and valid currency');
          if (step === 4 && !provider) return setErr('Choose an available connection method');
          setErr(null); setStep(step+1);
        }}>Next</Button>}
        {step === 5 && <Button type="submit" form="add-account" loading={busy} disabled={!provider}>Create account</Button>}
        {step === 6 && created && <Button onClick={() => { onCreated?.(created); onClose(); }}>Open account & next steps</Button>}
      </>}>
      <ol className="mb-5 flex items-center gap-1 overflow-x-auto text-[11.5px]" aria-label="Add account steps">{['Country','Bank','Account details','Connection method','Preferences','Status & next steps'].map((label,i) => { const n=i+1; const done=step>n; const active=step===n; return <li key={label} aria-current={active?'step':undefined} className="flex items-center gap-1 shrink-0"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium ${active ? 'bg-brand-700 text-white dark:bg-brand-500' : done ? 'bg-olive-50 text-olive-700 dark:bg-olive-900/30 dark:text-olive-300' : 'bg-surface-2 text-muted'}`}><span className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold ${active ? 'bg-white/20' : done ? 'bg-olive-600 text-white' : 'bg-line text-muted'}`}>{done ? '✓' : n}</span>{label}</span>{n<6 && <span className="h-px w-3 bg-line" aria-hidden />}</li>; })}</ol>
      {created && <Card><CardHeader title="Account created" /><p className="text-sm">{created.nickname} | {created.account_number_masked}</p><p className="text-sm mt-3">{created.connection?.connection_method === 'manual_statement_import' ? 'Manual Statements: upload an official export to import transactions. No live bank connection has been made.' : `Connection status: ${created.connection?.status ?? 'Not connected'}. Complete bank/provider authorisation on the next screen.`}</p><p className="text-xs text-muted mt-3">Adding an account does not verify a bank connection or create bank data.</p></Card>}
      {created && loginSaved && <Notice title="Bank login preference saved">{catalogBank?'Your selected bank portal and login details are saved for this account. Automatic submission requires a verified adapter.':loginMode==='password'?'Your saved bank login will be reused for password-mode runs.':'QR / bank app login selected.'} Bank verification may still be required.</Notice>}
      {created && loginPending && <Button loading={busy} onClick={async()=>{setBusy(true);try{await saveEnteredLogin(created);setErr(null);}catch(error){setErr(errorText(error));}finally{setBusy(false);}}}>Retry saving bank login</Button>}
      {created && !created.is_demo && (created.country_code==='AE'?<BankSpecificLogin key={created.id} account={created}/>:<BrowserBankConnection account={created} />)}
      {country && step<6 && <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-line bg-surface-2/60 px-4 py-3"><div><p className="text-[11px] uppercase tracking-wide text-muted">Selected country</p><p className="text-sm font-semibold text-ink">{countryName}</p></div>{(inst || profileChoice) && <><div><p className="text-[11px] uppercase tracking-wide text-muted">Bank</p><p className="text-sm font-medium text-ink">{inst?.name ?? otherName}</p></div><div><p className="text-[11px] uppercase tracking-wide text-muted">Account currency</p><p className="text-sm font-medium text-ink">{f.currency}</p></div></>}</div>}
      <form id="add-account" onSubmit={submit} className="space-y-5" noValidate>
        {err && <Notice tone="danger">{err}</Notice>}
        <section hidden={step > 2} className="grid grid-cols-1 sm:grid-cols-2 gap-4" aria-label="Bank">
          <div hidden={step !== 1}>
          <Field label="Country" htmlFor="country" required>
            <Select id="country" value={country} onChange={(e) => { setCountry(e.target.value); setInstId(''); setProfileChoice(''); setProvider(null); }}>
              <option value="">Select…</option>
              {countries.data?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </Select>
          </Field>
          </div><div hidden={step !== 2}><Field label="Bank name" htmlFor="inst" required>
            <Select id="inst" value={profileChoice ? `browser:${profileChoice}` : instId} disabled={!country} onChange={(e) => {
              const value = e.target.value;
              if (value.startsWith('browser:')) {
                const profile = browserProfiles.data?.find((p) => p.key === value.slice(8));
                setInstId(OTHER); setOtherName(profile?.name ?? ''); setProfileChoice(profile?.key ?? '');
              } else { setInstId(value); setProfileChoice(''); }
              setProvider(null);
            }}>
              <option value="">{country ? 'Select…' : 'Choose a country first'}</option>
              {bankOptions.map(({bank:i,ids}) => <option key={i.id} value={i.id}>{i.is_demo ? '[DEMO] ' : ''}{i.name} | {countryName} | {existing.data ? existing.data.filter(a=>ids.includes(a.institution.id)).length : '...'} existing account(s)</option>)}
              {browserProfiles.data?.filter((p) => !p.key.startsWith('ae_') && !insts.data?.items.some((i) => i.name.toLowerCase() === p.name.toLowerCase()))
                .map((p) => <option key={`browser:${p.key}`} value={`browser:${p.key}`}>{p.name} · website profile ({p.permission})</option>)}
              {country && <option value={OTHER}>My bank is not listed…</option>}
            </Select>
          </Field>
          </div>
          {step === 2 && instId === OTHER && !profileChoice && (
            <Field label="Bank name (as it appears on statements)" htmlFor="other">
              <Input id="other" value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="e.g. HDFC Bank" />
            </Field>
          )}
        </section>

        {step>=2&&step<=5&&catalogBank&&catalogValue&&<BankLoginFields bank={catalogBank} value={catalogValue} onChange={setCatalogDraft}/>}
        {step===2&&country==='AE'&&(inst||otherName)&&!catalogBank&&!loginCatalog.isLoading&&<Notice>Bank-specific login requirements have not been verified for this bank yet. Add the account and use its official statement exports; no generic password form is assumed.</Notice>}
        {step>=2 && step<=5 && savedProfile && <Card><CardHeader title={`${savedProfile.name} - bank login`} subtitle="Optional: configure now, save when you create the account." />
          <div className="grid gap-3 sm:grid-cols-2"><Field label="Bank login method" htmlFor="add-bank-login-mode"><Select id="add-bank-login-mode" value={loginMode} onChange={e=>{setLoginMode(e.target.value as 'password'|'qr');setLoginPassword('');setPasswordConsent(false);}}><option value="password">Customer ID / password</option><option value="qr">QR / bank app approval</option></Select></Field>
          {loginMode==='password' && <><Field label="Bank Customer ID / User ID" htmlFor="add-bank-login-id"><Input id="add-bank-login-id" autoComplete="off" value={loginId} onChange={e=>setLoginId(e.target.value)} maxLength={120} /></Field>
          {(savedProfile.capabilities.password_storage ?? savedProfile.capabilities.saved_login) && <Field label="Bank password (optional)" htmlFor="add-bank-login-password"><Input id="add-bank-login-password" type="password" autoComplete="new-password" value={loginPassword} onChange={e=>setLoginPassword(e.target.value)} /></Field>}</>}
          </div>
          {loginMode==='password' && (savedProfile.capabilities.password_storage ?? savedProfile.capabilities.saved_login) && <label className="mt-3 flex gap-2.5 items-center text-sm"><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" checked={passwordConsent} onChange={e=>setPasswordConsent(e.target.checked)} />Save my bank password encrypted for future runs</label>}
          {!savedProfile.capabilities.saved_login && (savedProfile.capabilities.password_storage ?? false) && <p className="mt-3 text-[13px] text-amber-700 dark:text-amber-300">Bank login profile needs review before saved credentials can be submitted. You can save them encrypted now; manual bank login remains available.</p>}
          <p className="mt-3 text-sm text-muted">{loginMode==='qr'?'Approve QR login on the official bank app when a run asks for it.':(savedProfile.capabilities.password_storage ?? savedProfile.capabilities.saved_login)?'Saved ID/password are reused for this account. OTP, CAPTCHA or app approval may still be needed.':'Only the bank ID can be saved for this profile. Enter your password on the official bank page; password fields need administrator review.'}</p>
        </Card>}
        {step===2 && (inst || profileChoice) && <Card><CardHeader title={inst?.name ?? otherName} subtitle={countryName}/><p className="text-sm text-muted">Add the savings/current account you hold at this bank.</p><p className="mt-3 text-sm">{savedProfile ? 'Bank website saved: no login URL needs to be entered. Bank approval is completed on the official page. Automatic statement collection depends on a reviewed bank setup.' : 'Statement upload is available. Automatic bank login is not set up for this bank yet; an administrator can configure it once.'}</p><p className="text-sm mt-3">{existing.isLoading ? 'Loading saved accounts...' : existing.error ? 'Existing accounts could not load. Try reopening this form.' : `${bankAccounts.length} account(s) already added for this bank`}</p>{bankAccounts.map(a=><p key={a.id} className="mt-2 text-sm">{a.nickname} | {a.account_number_masked} | {a.account_type.replaceAll('_',' ')} | {a.currency}</p>)}{inst?.logo_url && <img src={inst.logo_url} alt={`${inst.name} logo`} className="mt-3 h-12 max-w-44 object-contain bg-white rounded p-1"/>}</Card>}
        {step===3 && <Notice>Enter the details of the account you hold at {inst?.name ?? otherName}. You can add more accounts at this bank later.</Notice>}
        {step === 4 && (inst || bankName.length >= 2) && (
          <section aria-label="Connection method" className="space-y-2.5">
            <div className="flex items-center gap-2"><h3 className="text-sm font-semibold text-ink">Connection method</h3>
              <Badge tone="info">Determined by real integration availability</Badge></div>
            {methods.isLoading ? <TableSkeleton rows={2} /> : methods.error ? <Notice tone="danger">{errorText(methods.error)}</Notice> : (
              <div role="radiogroup" className="space-y-2.5">
                {methods.data?.map((m) => <MethodCard key={m.method + (m.provider_code ?? '')} m={m}
                  selected={provider === m.provider_code && !!m.provider_code} simple onSelect={() => setProvider(m.provider_code)} />)}
              </div>
            )}
            {chosen?.method === 'manual_statement_import' && (
              <Notice tone="warning">Manual import is a fallback: you will need to upload statements yourself and nothing is collected automatically.</Notice>
            )}
          </section>
        )}

        <section hidden={step !== 3} className="grid grid-cols-1 sm:grid-cols-2 gap-4" aria-label="Account details">
          <Field label="Account display name" htmlFor="nick" required>
            <Input id="nick" value={f.nickname} onChange={(e) => setF({ ...f, nickname: e.target.value })} placeholder="e.g. Household savings" />
          </Field>
          <Field label="Account type" htmlFor="type">
            <Select id="type" value={f.account_type} onChange={(e) => setF({ ...f, account_type: e.target.value })}>
              {TYPES.map((t) => <option key={t} value={t}>{t.replace('_', ' ').replace(/^./, (c) => c.toUpperCase())}</option>)}
            </Select>
          </Field>
          <Field label="Account number" htmlFor="num" hint="Encrypted at rest; only the last four digits are ever displayed. Used to match the account shared by the provider.">
            <Input id="num" value={f.account_number ?? ''} autoComplete="off" onChange={(e) => setF({ ...f, account_number: e.target.value })} />
          </Field>
          <Field label="Currency" htmlFor="ccy" required>
            <Input id="ccy" value={f.currency} maxLength={3} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Account holder" htmlFor="holder">
            <Input id="holder" value={f.holder_name ?? ''} onChange={(e) => setF({ ...f, holder_name: e.target.value })} />
          </Field>
          <Field label="Low-balance alert threshold" htmlFor="thr" hint={`In ${f.currency || 'account currency'}`}>
            <Input id="thr" inputMode="decimal" value={f.low_balance_threshold ?? ''}
              onChange={(e) => setF({ ...f, low_balance_threshold: e.target.value.replace(/[^\d.]/g, '') })} />
          </Field>
        </section>

        {step === 3 && inst?.is_demo && (
          <Field label="Demo scenario" htmlFor="sc" hint="Simulate provider behaviour to explore failure handling">
            <Select id="sc" value={f.demo_scenario ?? 'ok'} onChange={(e) => setF({ ...f, demo_scenario: e.target.value })}>
              <option value="ok">Healthy connection</option><option value="otp_required">Requires one-time passcode</option>
              <option value="provider_down">Provider downtime</option><option value="consent_expired">Consent expired</option>
              <option value="auth_failed">Authentication failed</option>
            </Select>
          </Field>
        )}

        <section hidden={step !== 5} aria-label="Automation" className="rounded-lg border border-line p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div><p className="text-sm font-medium text-ink">Automatic banking automation</p>
              <p className="text-[12px] text-muted">Starts only after the connection is authorised and verified.</p></div>
            <Toggle label="Enable automation" checked={!!f.automation_enabled} onChange={(v) => setF({ ...f, automation_enabled: v })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Automation schedule" htmlFor="sched">
              <Select id="sched" value={scheduleMode} onChange={(e) => setScheduleMode(e.target.value as 'org' | 'custom')}>
                <option value="org">Organisation schedule</option><option value="custom">Custom for this account</option>
              </Select>
            </Field>
            {scheduleMode === 'custom' && <>
              <Field label="Cron" htmlFor="cron" hint="e.g. 0 7,19 * * * (07:00 and 19:00)">
                <Input id="cron" className="font-mono" value={f.sync_schedule ?? ''} onChange={(e) => setF({ ...f, sync_schedule: e.target.value })} />
              </Field>
              <Field label="Time zone" htmlFor="tz">
                <Input id="tz" value={f.timezone ?? ''} placeholder={country === 'IN' ? 'Asia/Kolkata' : 'Europe/London'}
                  onChange={(e) => setF({ ...f, timezone: e.target.value })} />
              </Field>
            </>}
          </div>
        </section>
      </form>
    </Modal>
  );
}
