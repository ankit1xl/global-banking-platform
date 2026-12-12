import { Bar,BarChart,CartesianGrid,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis } from 'recharts';
import { Card,CardHeader } from '@/components/ui/primitives';
import { SERIES } from '@/features/charts/Charts';
import type { Group } from '@/services/expenses';
import { useUi } from '@/stores/ui';
import { money } from '@/utils/format';

/** Restrained single-series chart per currency; colours come from the shared chart palette so light/dark stay consistent. */
export function ExpenseChart({title,rows,line=false}:{title:string;rows:Group[];line?:boolean}){
 const dark=useUi(s=>s.theme)==='dark';const colour=dark?SERIES.brandDark:SERIES.brand;const grid=dark?'#2A2C45':'#E8E9F1';const axis=dark?'#8E91AE':'#6B6F8A';
 const tooltip={background:dark?'#191B2E':'#FFFFFF',border:`1px solid ${dark?'#2C2E4A':'#E4E6EF'}`,borderRadius:10,fontSize:12,boxShadow:'0 8px 24px -8px rgba(0,0,0,.2)'};
 const currencies=[...new Set(rows.map(r=>r.currency))];
 return <Card><CardHeader title={title} subtitle="Confirmed records only. Each chart uses one currency."/>{!currencies.length?<p className="py-12 text-center text-sm text-muted">No verified expenditure for these filters.</p>:currencies.map(currency=>{const data=rows.filter(r=>r.currency===currency).map(r=>({label:r.label,Expenditure:Number(r.amount)}));const fmt=(v:unknown)=>money(Number(v),currency);
 return <div key={currency}>{currencies.length>1&&<p className="mb-2 mt-4 eyebrow">{currency}</p>}<div className="h-64 min-w-0"><ResponsiveContainer width="100%" height="100%">{line?<LineChart data={data} margin={{top:8,right:8,left:0,bottom:0}}><CartesianGrid vertical={false} stroke={grid}/><XAxis dataKey="label" tick={{fill:axis,fontSize:11}} tickLine={false} axisLine={false} minTickGap={24}/><YAxis tick={{fill:axis,fontSize:11}} tickLine={false} axisLine={false} width={64} tickFormatter={v=>money(v,currency,{compact:true})}/><Tooltip contentStyle={tooltip} formatter={fmt}/><Line dataKey="Expenditure" stroke={colour} strokeWidth={2} dot={false} activeDot={{r:4}} connectNulls={false} isAnimationActive={false}/></LineChart>:<BarChart data={data} margin={{top:8,right:8,left:0,bottom:0}}><CartesianGrid vertical={false} stroke={grid}/><XAxis dataKey="label" tick={{fill:axis,fontSize:11}} tickLine={false} axisLine={false} minTickGap={24}/><YAxis tick={{fill:axis,fontSize:11}} tickLine={false} axisLine={false} width={64} tickFormatter={v=>money(v,currency,{compact:true})}/><Tooltip contentStyle={tooltip} formatter={fmt} cursor={{fill:dark?'rgba(255,255,255,.04)':'rgba(16,24,40,.04)'}}/><Bar dataKey="Expenditure" fill={colour} radius={[4,4,0,0]} maxBarSize={36} isAnimationActive={false}/></BarChart>}</ResponsiveContainer></div></div>;})}</Card>;
}
