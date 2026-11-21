import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Database, Search, ChevronDown } from 'lucide-react';
import { Badge, Input } from '@/components/ui/primitives';
import { date, dateTime, money, titleCase } from '@/utils/format';

type Row = Record<string, unknown>;
const first = (row: Row, keys: string[]) => keys.map(k => row[k]).find(v => v !== null && v !== undefined && v !== '');
function display(key: string, value: unknown, row: Row): string {
  if (value === null || value === undefined || value === '') return 'Not provided';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map(v => display('', v, row)).join(', ') || 'None';
  if (typeof value === 'object') return Object.entries(value as Row).map(([k,v]) => `${titleCase(k)}: ${display(k,v,row)}`).join(' | ');
  if (/(^|_)(date|at)$/.test(key) && /^\d{4}-\d{2}-\d{2}/.test(String(value))) return String(value).length > 10 ? dateTime(String(value)) : date(String(value));
  if (['amount','net_amount','total_amount'].includes(key) && row.currency && Number.isFinite(Number(value))) return money(String(value), String(row.currency));
  return String(value);
}
export function RecordTable({ items, loading }: { items: Row[]; loading: boolean }) {
  const [search, setSearch] = useState('');
  const reduced = useReducedMotion();
  const filtered = items.filter(row => Object.values(row).some(v => display('',v,row).toLowerCase().includes(search.toLowerCase())));
  return <div>
    <div className="relative mb-4 max-w-md"><Search aria-hidden="true" className="absolute left-3 top-3 h-4 w-4 text-muted" /><Input aria-label="Search loaded records" placeholder="Search this page by name, reference or status..." className="pl-9" value={search} onChange={e=>setSearch(e.target.value)} /></div>
    {loading ? <p role="status" className="animate-pulse py-10 text-center text-muted">Loading Finzola records...</p> : !filtered.length ? <div className="rounded-2xl border border-dashed border-line bg-surface-2 p-10 text-center"><Database className="mx-auto mb-3 h-8 w-8 text-muted" /><p className="font-medium">{items.length ? 'No matching records on this page' : 'No records imported for this domain'}</p><p className="mt-2 text-sm text-muted">{items.length ? 'Try another search or clear the search field.' : 'Choose another domain or fetch again. Any access error appears above.'}</p></div> : <div className="space-y-3">{filtered.map((row,index)=> {
      const title = first(row,['purpose','title','name','description','invoice_number','email']) ?? 'Finzola record';
      const status = first(row,['status','approval_status','payment_status']);
      const amountKey = ['net_amount','amount','total_amount'].find(k=>row[k]!==undefined && row[k]!==null);
      const recordDate = first(row,['expense_date','due_date','created_at','date']);
      return <motion.div key={String(row.id ?? index)} initial={reduced ? false : {opacity:0,y:8}} animate={{opacity:1,y:0}} transition={{duration:.22,delay:Math.min(index*.025,.15)}} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm transition-shadow hover:shadow-md">
        <div className="grid gap-4 p-5 sm:grid-cols-[1fr_auto]">
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="break-words font-semibold">{String(title)}</h3>{status!==undefined&&<Badge tone={['approved','paid','completed'].includes(String(status).toLowerCase())?'success':'neutral'}>{titleCase(String(status))}</Badge>}</div><p className="mt-2 break-all text-xs text-muted">Record ID: {String(row.id ?? 'Unavailable')}</p>{recordDate!==undefined&&<p className="mt-1 text-sm text-muted">{display('date',recordDate,row)}</p>}</div>
          {amountKey&&<div className="text-left sm:text-right"><p className="text-xs text-muted">{titleCase(amountKey)}</p><p className="mt-1 text-xl font-semibold tabular-nums">{display(amountKey,row[amountKey],row)}</p>{!row.currency&&<p className="text-xs text-muted">Currency not provided</p>}</div>}
        </div>
        <details className="border-t border-line"><summary className="flex cursor-pointer items-center justify-between bg-surface-2 px-5 py-3 text-sm font-medium">View complete record<ChevronDown aria-hidden="true" className="h-4 w-4" /></summary><dl className="grid gap-x-6 gap-y-4 p-5 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(row).map(([key,value])=><div key={key} className="min-w-0"><dt className="mb-1 text-xs font-medium text-muted">{titleCase(key)}</dt><dd className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{display(key,value,row)}</dd></div>)}</dl></details>
      </motion.div>;
    })}</div>}
  </div>;
}
