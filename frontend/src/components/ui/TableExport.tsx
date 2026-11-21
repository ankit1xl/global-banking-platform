import { useEffect, useState } from 'react';
import { Download, Trash2, RotateCcw } from 'lucide-react';
import { Button } from './primitives';
import { ConfirmDialog } from './Modal';
import { useAuth } from '@/stores/auth';
import { download, request } from '@/services/http';
import { useAction } from '@/hooks/useMutationToast';

export function useTableSelection(scope: string, rows: {id:string}[] | undefined) {
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [all,setAll]=useState(false);
  useEffect(()=>{ setSelected(new Set()); setAll(false); },[scope]);
  return {selected,all,setAll,clear:()=>{setSelected(new Set());setAll(false);},
    tableSelected:all?new Set(rows?.map(r=>r.id)):selected,
    onSelect:(next:Set<string>)=>{setAll(false);setSelected(next);} };
}
export type TableSelection=ReturnType<typeof useTableSelection>;
export function TableExport({resource,filters,total,selection,archived=false,onArchiveViewChange,onChanged}:{archived?:boolean;onArchiveViewChange?:(value:boolean)=>void;onChanged?:()=>void;resource:'jobs'|'statements'|'transactions'|'audit'|'balances';filters:Record<string,unknown>;total:number;selection:TableSelection}) {
  const {selected,all,setAll,clear}=selection;
  const can=useAuth(s=>s.can);
  const permissions={jobs:'automation:manage',statements:'statements:write',transactions:'transactions:write',audit:'settings:manage',balances:'accounts:write'};
  const [preview,setPreview]=useState<{ids:string[];count:number;blocked:number;description:string;action:string}|null>(null);
  const action=archived?'restore':'archive';
  const cleanFilters=Object.fromEntries(Object.entries({...filters,archived} as Record<string,unknown>).filter(([,v])=>v!==''&&v!==undefined&&v!==null));
  const inspect=useAction(()=>request<{ids:string[];count:number;blocked:number;description:string;action:string}>(`/records/${resource}/archive-preview`,{method:'POST',body:{action,filters:cleanFilters,...(all?{}:{ids:[...selected]})}}),{onSuccess:setPreview});
  const remove=useAction(()=>request<{count:number;cancelled_jobs:number;action:string}>(`/records/${resource}/archive`,{method:'POST',body:{action:preview!.action,filters:cleanFilters,ids:preview!.ids}}),{
    invalidate:[['jobs'],['automation'],['statements'],['transactions'],['balances'],['audit'],['analytics'],['recon']],
    success:r=>`${r.count} record(s) ${r.action==='restore'?'restored':'moved to archive'}${r.cancelled_jobs?`; ${r.cancelled_jobs} queued job(s) cancelled`:''}`,
    onSuccess:()=>{setPreview(null);clear();onChanged?.();}});
  const run=useAction((format:'csv'|'xlsx'|'zip')=>download(`/exports/${resource}`,undefined,`${resource}.${format}`,
    {format,filters: Object.fromEntries(Object.entries(filters).filter(([,v])=>v!=='' && v!==undefined && v!==null)),
      ...(all || !selected.size ? {} : {ids:[...selected]})}),{success:'Export downloaded'});
  return <><div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/60 p-3 text-sm">
    <span className="mr-auto text-muted">{all?`All ${total} filtered results selected`:selected.size?`${selected.size} selected across pages`:`${total} results. Tick rows or export the filtered table.`}</span>
    {onArchiveViewChange&&<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={archived} onChange={e=>{clear();onArchiveViewChange(e.target.checked);}} />Show archived</label>}
    {can(permissions[resource])&&<Button size="sm" variant={archived?'outline':'danger'} icon={archived?<RotateCcw className="h-3.5 w-3.5" />:<Trash2 className="h-3.5 w-3.5" />} disabled={!all&&!selected.size} loading={inspect.isPending} onClick={()=>inspect.mutate(undefined)}>{archived?'Restore selected':'Delete selected'}</Button>}
    {!all && total>0 && <Button size="sm" variant="outline" onClick={()=>setAll(true)}>Select all {total} results</Button>}
    {(all || selected.size>0) && <Button size="sm" variant="ghost" onClick={clear}>Clear selection</Button>}
    <Button size="sm" variant="outline" icon={<Download className="h-3.5 w-3.5" />} disabled={!total} loading={run.isPending} onClick={()=>run.mutate('csv')}>{selected.size || all?'Export selected CSV':'Export filtered CSV'}</Button>
    <Button size="sm" variant="outline" disabled={!total} loading={run.isPending} onClick={()=>run.mutate('xlsx')}>{selected.size || all?'Export selected Excel':'Export filtered Excel'}</Button>
    {resource==='statements'&&<Button size="sm" variant="outline" disabled={!total} loading={run.isPending} onClick={()=>run.mutate('zip')}>Download original files ZIP</Button>}
    {resource==='statements'&&<span className="w-full text-xs text-muted">CSV/Excel export table data. ZIP includes original files and saved bank screenshots (up to 100 statements / 100 MB). Original PDF passwords stay in place.</span>}
    {total>10000 && <span className="w-full text-xs text-muted">Exports support up to 10,000 rows. Narrow filters for a larger table.</span>}
  </div><ConfirmDialog open={!!preview} onClose={()=>{if(!remove.isPending)setPreview(null);}} title={preview?.action==='restore'?`Restore ${preview.count} selected records?`:`Delete ${preview?.count??0} selected records from this list?`} body={<><p>{preview?.description}</p>{!!preview?.blocked&&<p className="mt-2">{preview.blocked} running job(s) cannot be removed and will remain visible.</p>}<p className="mt-2">This confirmation applies to the {preview?.count??0} records in the reviewed selection. Use Show archived to find and restore removed rows.</p></>} confirmLabel={preview?.action==='restore'?'Restore selected':'Delete from list'} destructive={preview?.action!=='restore'} disabled={!preview?.count} loading={remove.isPending} onConfirm={()=>remove.mutate(undefined)} /></>;
}
