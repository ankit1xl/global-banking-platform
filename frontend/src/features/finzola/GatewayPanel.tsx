import { RecordTable } from './RecordTable';
import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, KeyRound, RefreshCw } from 'lucide-react';
import clsx from 'clsx';
import { Button, Card, CardHeader, Field, Input, Select, Badge, Toggle } from '@/components/ui/primitives';
import { Notice } from '@/components/ui/layout';
import { Pagination } from '@/components/ui/DataTable';
import { useAction } from '@/hooks/useMutationToast';
import { download } from '@/services/http';
import { dateTime } from '@/utils/format';
import { DOMAINS, finzolaApi, ROOT, type Domain, type GatewayConfig } from './api';

export function GatewayPanel({ config, editable, recordsOnly=false }: { config: GatewayConfig; editable: boolean; recordsOnly?:boolean }) {
  const [key, setKey] = useState('');
  const [domains, setDomains] = useState<Domain[]>(config.domains);
  const [poll, setPoll] = useState(config.polling_enabled);
  const [interval, setInterval] = useState<5 | 15 | 60>(config.interval_minutes);
  const [domain, setDomain] = useState<Domain>('expenses');
  const [page, setPage] = useState(1);
  useEffect(() => { setDomains(config.domains); setPoll(config.polling_enabled); setInterval(config.interval_minutes); },
    [config.domains, config.polling_enabled, config.interval_minutes]);
  const save = useAction(() => finzolaApi.saveConfig({ ...(key ? { api_key: key } : {}), domains,
    polling_enabled: poll, interval_minutes: interval }), { success: 'Gateway settings saved',
    invalidate: [['finzola']], onSuccess: () => setKey('') });
  const fetch = useAction(finzolaApi.fetch, { success: 'Fetch queued. Domain status updates below.', invalidate: [['finzola']] });
  const data = useQuery({ queryKey: ['finzola', 'records', domain, page], queryFn: () => finzolaApi.records(domain, page),
    refetchInterval: 5000 });
  const exportData = useAction((format: 'csv' | 'json') => download(`${ROOT}/custom-api/data/${domain}/export`, { format }, `finzola-${domain}.${format}`));
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(undefined); };
  const total = data.data?.total ?? 0;
  return <div className="space-y-4">
    {config.configured && config.authorization_valid === false && <Notice tone="warning">Gateway authorizer access changed. An authorized editor must save the settings and fetch fresh data before comparison can continue.</Notice>}
    {!recordsOnly&&<><Card><CardHeader icon={<KeyRound className="h-4 w-4" />} title="Import from Finzola" subtitle="The gateway key stays encrypted on this computer’s server. Existing cached records remain visible if a fetch fails." action={<Badge tone={config.configured ? 'success' : 'neutral'} dot>{config.configured ? 'Key saved' : 'Setup needed'}</Badge>} />
      <form onSubmit={submit} className="space-y-5">
        <Field label="Finzola gateway key" htmlFor="fz-gateway-key" hint={config.configured ? 'Leave blank to keep the saved key. Saving a replacement clears cached access.' : 'Use your approved gateway key; the organization webhook key is a separate credential.'}>
          <Input id="fz-gateway-key" type="password" autoComplete="new-password" value={key} disabled={!editable} required={!config.configured} onChange={e => setKey(e.target.value)} />
        </Field>
        <fieldset><legend className="label">Domains to import</legend><div className="flex flex-wrap gap-2">{DOMAINS.map(d => { const on = domains.includes(d); return <label key={d} className={clsx('flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm capitalize transition-colors', on ? 'border-brand-300 bg-brand-50 text-brand-800 dark:border-brand-700 dark:bg-brand-900/30 dark:text-brand-100' : 'border-line text-ink hover:bg-surface-2', !editable && 'cursor-not-allowed opacity-60')}><input type="checkbox" className="h-4 w-4 rounded border-line-strong accent-brand-700" checked={on} disabled={!editable} onChange={e => setDomains(e.target.checked ? [...domains, d] : domains.filter(v => v !== d))} />{d}</label>; })}</div></fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-4 rounded-lg border border-line bg-surface-2/40 px-3.5 py-3"><div><p className="text-sm font-medium text-ink">Fetch automatically</p><p className="text-[12.5px] text-muted">Poll Finzola on the interval below.</p></div><Toggle label="Fetch automatically" checked={poll} disabled={!editable} onChange={setPoll} /></div>
          <Field label="Fetch interval" htmlFor="fz-interval"><Select id="fz-interval" value={interval} disabled={!editable} onChange={e => setInterval(Number(e.target.value) as 5 | 15 | 60)}>{[5,15,60].map(n => <option key={n} value={n}>Every {n} minutes</option>)}</Select></Field>
        </div>
        <p className="text-xs text-muted leading-relaxed">Automatic fetch needs the computer, backend and Automation Center master switch on. Next due: {dateTime(config.next_due)}. This imports full snapshots, not remote incremental pages.</p>
        {editable && <div className="-mx-5 -mb-5 flex flex-wrap justify-end gap-2 rounded-b-xl border-t border-line bg-surface-2/60 px-5 py-3"><Button type="button" variant="outline" disabled={!config.configured} loading={fetch.isPending} icon={<RefreshCw className="h-4 w-4" />} onClick={() => fetch.mutate(undefined)}>Fetch now</Button><Button type="submit" loading={save.isPending} disabled={!domains.length}>Save gateway settings</Button></div>}
      </form>
    </Card>
    <Card><CardHeader title="Domain freshness" subtitle="A successful domain replaces its snapshot, including an empty result. Failed domains retain the previous data and show an error." />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{config.domains.map(d => { const state = config.state[d]; return <div key={d} className="rounded-lg border border-line p-4"><div className="flex items-center justify-between gap-2"><strong className="text-sm capitalize text-ink">{d}</strong><Badge dot tone={state?.error ? 'warning' : state?.last_success ? 'success' : 'neutral'}>{state?.error ? 'Fetch failed' : state?.last_success ? `${state.count} records` : 'Not fetched'}</Badge></div><p className="mt-2 text-xs text-muted">Last success: {dateTime(state?.last_success)}</p>{state?.error && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{state.error}</p>}</div>; })}</div>
    </Card>
    </>}
    <Card padded={false}><div className="p-5 pb-0"><CardHeader title={recordsOnly?"Fetched data":"Imported records"} subtitle="Readable records imported from Finzola. Open a record to see every field; Finzola status does not confirm a bank payment." /></div>
      {(data.data?.state?.error??config.state[domain]?.error)&&<div className="px-5 pb-4"><Notice tone="warning">{data.data?.state?.error??config.state[domain]?.error}. {total>0?'Showing previously cached records; the latest fetch did not succeed.':'No records were imported for this domain. Check the gateway key under Import expenses, then fetch again.'}</Notice></div>}
      <div className="flex flex-col gap-2 border-y border-line bg-surface-2/40 p-3 sm:flex-row sm:items-center">
        <Select aria-label="Record domain" className="sm:w-56 capitalize" value={domain} onChange={e => { setDomain(e.target.value as Domain); setPage(1); }}>{DOMAINS.map(d => <option key={d} value={d}>{d}</option>)}</Select>
        <span className="hidden text-[12.5px] text-muted lg:inline num">{total} records</span>
        <div className="flex flex-wrap gap-2 sm:ml-auto">{recordsOnly && editable && <Button size="sm" disabled={!config.configured} loading={fetch.isPending} icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => fetch.mutate(undefined)}>Refresh from Finzola</Button>}<Button size="sm" variant="outline" loading={exportData.isPending} icon={<Download className="h-3.5 w-3.5" />} onClick={() => exportData.mutate('csv')}>Export CSV</Button><Button size="sm" variant="outline" icon={<Download className="h-3.5 w-3.5" />} onClick={() => exportData.mutate('json')}>Export JSON</Button></div></div>
      {data.isError ? <div className="p-5"><Notice tone="warning" action={<Button size="sm" onClick={() => data.refetch()}>Retry</Button>}>Records could not load.</Notice></div> : <>
        <div className="p-5"><RecordTable key={domain+page} items={data.data?.items ?? []} loading={data.isLoading} /></div>
        <Pagination page={page} pages={Math.max(1, Math.ceil(total / 25))} total={total} pageSize={25} onPage={setPage} />
      </>}
    </Card>
  </div>;
}
