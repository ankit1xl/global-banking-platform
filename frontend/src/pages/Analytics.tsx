import { FinancialWorkbench } from '@/features/analytics/FinancialWorkbench';
import { Tabs } from '@/components/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, RefreshCw, Wallet, Activity } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Select } from '@/components/ui/primitives';
import { Notice, PageHeader, StatCard } from '@/components/ui/layout';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { BalanceArea, Donut, FlowBars, HBars, RateLine } from '@/features/charts/Charts';
import { analyticsApi } from '@/services/api';
import { money, dateTime } from '@/utils/format';

function ExchangeRateReporting(){
 const [includeDemo,setIncludeDemo]=useState(false);
 const [days,setDays]=useState(30);const [currency,setCurrency]=useState('');
 const selectedCurrency=currency||undefined;
 const summary=useQuery({queryKey:['analytics','summary',currency,includeDemo],queryFn:()=>analyticsApi.summary(selectedCurrency,includeDemo),refetchInterval:30000});
 const hist=useQuery({queryKey:['analytics','hist',days,currency,includeDemo],queryFn:()=>analyticsApi.balanceHistory(days,selectedCurrency,includeDemo),refetchInterval:30000});
 const flow=useQuery({queryKey:['analytics','flow',days,currency,includeDemo],queryFn:()=>analyticsApi.cashFlow(days,selectedCurrency,includeDemo),refetchInterval:30000});
 const monthly=useQuery({queryKey:['analytics','monthly',currency,includeDemo],queryFn:()=>analyticsApi.monthly(12,selectedCurrency,includeDemo),refetchInterval:30000});
 const dist=useQuery({queryKey:['analytics','dist',currency,includeDemo],queryFn:()=>analyticsApi.distributions(selectedCurrency,includeDemo),refetchInterval:30000});
 const perf=useQuery({queryKey:['analytics','perf',includeDemo],queryFn:()=>analyticsApi.reconPerformance(12,includeDemo),refetchInterval:30000});
 const initialCurrency=useRef(false);
 useEffect(()=>{if(!initialCurrency.current&&dist.data){initialCurrency.current=true;if(dist.data.currencies.length===1&&dist.data.currencies[0].converted===null)setCurrency(dist.data.currencies[0].currency);}},[dist.data]);
 const queries=[summary,hist,flow,monthly,dist,perf];
 const ccy=currency||summary.data?.reporting_currency||dist.data?.reporting_currency;
 const currencies=[...new Set([...(ccy?[ccy]:[]),...(dist.data?.currencies.map(c=>c.currency)??[])])];
 const flows=flow.data?.series??[];
 const inflow=flows.reduce((a,d)=>a+(d.inflow??0),0);const outflow=flows.reduce((a,d)=>a+(d.outflow??0),0);
 const missing=[...new Set([...(hist.data?.fx_missing??[]),...(flow.data?.fx_missing??[]),...(monthly.data?.fx_missing??[]),...(dist.data?.fx_missing??[])])];
 const flowUnavailable=!!flow.data?.fx_missing?.length;
 const spending=(dist.data?.categories??[]).filter(c=>c.debits>0);
 const top=spending[0];
 const errors=queries.find(q=>q.isError);
 const moneyValue=(v:number|null|undefined)=>!ccy||v==null?'Not available':money(v,ccy);
 return <>
  <PageHeader eyebrow="Financial intelligence" title="Know where your money stands" subtitle="Recorded bank balances, money movement and checks that need your attention."
   actions={<div className="flex flex-wrap items-center gap-2 max-w-full"><label className="flex gap-2 items-center text-xs"><input type="checkbox" checked={includeDemo} onChange={e=>setIncludeDemo(e.target.checked)} />Include demo data</label><Select className="w-full sm:w-auto sm:max-w-64" aria-label="Analytics currency" value={currency} onChange={e=>setCurrency(e.target.value)}><option value="">Organisation reporting currency</option>{currencies.map(c=><option key={c} value={c}>{c} view</option>)}</Select><Select className="w-full sm:w-auto" aria-label="Analytics period" value={days} onChange={e=>setDays(Number(e.target.value))}>{[14,30,60,90,180,365].map(d=><option key={d} value={d}>Last {d} days</option>)}</Select><Button variant="outline" icon={<RefreshCw className="h-4 w-4" />} onClick={()=>queries.forEach(q=>q.refetch())}>Refresh</Button></div>} />
  {errors&&<Card className="mb-4"><ErrorState error={errors.error} onRetry={()=>queries.forEach(q=>q.refetch())} /></Card>}
  <div className="mb-5 rounded-2xl bg-gradient-to-br from-brand-900 via-brand-700 to-indigo-600 p-6 text-white shadow-sm">
   <div className="flex flex-wrap items-start justify-between gap-5"><div><span className="text-xs uppercase tracking-widest text-white/70">Your money at a glance - {ccy??'Loading currency'}</span><h2 className="mt-2 text-2xl font-semibold">{flowUnavailable?'Choose a currency or add exchange rates':!flow.data?'Loading your bank activity':inflow>outflow?'More money came in than went out':outflow>inflow?'More money went out than came in':'Money in and out are level'}</h2><p className="mt-2 max-w-2xl text-sm text-white/80">{flowUnavailable?'Some amounts cannot be converted. Choose the original currency above or record an exchange rate on Balances.':flow.data?`${moneyValue(inflow)} received and ${moneyValue(outflow)} spent over ${days} days. These are recorded transactions, not a forecast.`:'Your saved records are being loaded.'}</p></div><Activity className="h-12 w-12 text-white/60" /></div>
   <div className="mt-5 flex flex-wrap gap-4 text-xs text-white/80"><span>{summary.data?.total_accounts??'...'} accounts</span><span>{summary.data?.pending_statements??'...'} statements waiting for processing</span><span>Updated {summary.dataUpdatedAt?dateTime(new Date(summary.dataUpdatedAt).toISOString()):'...'}</span>{(summary.data?.demo_accounts??0)>0&&<Badge tone="warning">Includes demo accounts</Badge>}</div>
  </div>
  {missing.length>0&&<div className="mb-4"><Notice tone="warning">Missing exchange rates for {missing.join(', ')}. These amounts are excluded from converted totals. <Link className="link" to="/balances">Review balances and rates</Link>. You can select the original currency above without changing organisation settings.</Notice></div>}
  <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
   <StatCard label="Last reported balance" value={moneyValue(summary.data?.reported_balance.total_reporting)} sub="Latest available source per account; check source dates" icon={<Wallet className="h-5 w-5" />} tone="brand" />
   <StatCard label="Money in" value={flow.data&&!flowUnavailable?moneyValue(inflow):'Not available'} sub={`Credits - last ${days} days`} icon={<ArrowDownLeft className="h-5 w-5" />} tone="olive" />
   <StatCard label="Money out" value={flow.data&&!flowUnavailable?moneyValue(outflow):'Not available'} sub={`Debits - last ${days} days`} icon={<ArrowUpRight className="h-5 w-5" />} tone="accent" />
   <StatCard label="Net movement" value={flow.data&&!flowUnavailable?moneyValue(inflow-outflow):'Not available'} sub="Money in minus money out" tone={inflow>=outflow?'olive':'amber'} />
  </div>
  <div className="grid lg:grid-cols-3 gap-4">
   <Card className="lg:col-span-2"><CardHeader title="Money in vs money out" subtitle={`Daily recorded movement - ${days} days`} />{flowUnavailable?<EmptyState title="Conversion unavailable" body="Select the bank currency or record an exchange rate." />:flow.data?<FlowBars data={flows} currency={ccy!} height={300} />:<EmptyState title="Loading activity" />}</Card>
   <Card><CardHeader title="How money moved" subtitle="Share of money received and spent" />{flow.data&&!flowUnavailable&&(inflow>0||outflow>0)?<Donut data={[{name:'Money in',value:inflow,colour:'#97AC3B'},{name:'Money out',value:outflow,colour:'#2B296E'}]} currency={ccy!} height={220} />:<EmptyState title="No comparable movement" />}<p className="mt-3 text-sm text-muted">Average spending per day: {flow.data&&!flowUnavailable?moneyValue(outflow/days):'Not available'}.</p></Card>
   <Card className="lg:col-span-2"><CardHeader title="Recorded balance trend" subtitle={hist.data?.basis} />{hist.data?.series.some(d=>d.balance!==null)?<BalanceArea data={hist.data.series} currency={ccy!} height={280} />:<EmptyState title="No comparable balance history" body="A verified statement with running balances or an exchange rate may be needed." />}</Card>
   <Card><CardHeader title="What needs attention" /><div className="space-y-4 text-sm"><Link className="block rounded-xl bg-surface-2 p-4" to="/statements"><strong>{summary.data?.pending_statements??'...'}</strong> statements waiting to process<span className="block text-xs text-muted">Unlock or review the source document</span></Link><Link className="block rounded-xl bg-surface-2 p-4" to="/reconciliation"><strong>{summary.data?.reconciliation.suggested??'...'}</strong> suggested matches<span className="block text-xs text-muted">Confirm or reject proposed pairs</span></Link><Link className="block rounded-xl bg-surface-2 p-4" to="/audit-logs#mail-activity">Email setup &amp; delivery history<span className="block text-xs text-muted">SMTP accepted, failed, pending and skipped</span></Link></div></Card>
   <Card><CardHeader title="Where spending went" subtitle="Recorded debits - last 30 days" />{spending.length?<Donut data={spending.map(c=>({name:c.name,value:c.debits,colour:c.colour}))} currency={ccy!} />:<EmptyState title="No comparable spending categories" />}{top&&<p className="text-sm text-muted mt-3">Largest category: <strong>{top.name}</strong> - {moneyValue(top.debits)}. <Link className="link" to="/transactions">Review transactions</Link></p>}</Card>
   <Card className="lg:col-span-2"><CardHeader title="Spending by category" subtitle="Last 30 days; categorise transactions to improve this view" />{spending.length?<HBars data={spending.map(c=>({name:c.name,value:c.debits,colour:c.colour}))} currency={ccy!} height={280} />:<EmptyState title="No category totals available" />}</Card>
   <Card><CardHeader title="Balance by bank" subtitle="Positive reported balances; source dates can differ" />{dist.data?.banks.some(b=>b.value>0)?<Donut data={dist.data.banks.filter(b=>b.value>0)} currency={ccy!} />:<EmptyState title="No positive converted balances" />}{dist.data?.banks.some(b=>b.value<0)&&<p className="text-xs text-muted">Negative balances are excluded from the donut. Review them on Balances.</p>}</Card>
   <Card><CardHeader title="Currency exposure" subtitle={`Converted to ${ccy??'reporting currency'}`} />{dist.data?.currencies.some(c=>c.converted!==null&&c.converted>0)?<Donut data={dist.data.currencies.filter(c=>c.converted!==null&&c.converted>0).map(c=>({name:c.currency,value:c.converted!}))} currency={ccy!} />:<EmptyState title="No positive converted exposure" />}</Card>
  </div>
  <Card className="mt-4"><CardHeader title="Monthly activity" subtitle="Recorded credits and debits over 12 months" />{monthly.data?.series.length&&!monthly.data.fx_missing?.length?<FlowBars data={monthly.data.series} currency={ccy!} xKey="month" inKey="credits" outKey="debits" height={280} />:<EmptyState title="No comparable monthly totals" />}</Card>
  <Card className="mt-4"><CardHeader title="Cash-book matching performance" subtitle="12 weeks. Statement-only checks are excluded from the match-rate denominator. Repeat runs remain separate history." />{perf.data?.series.length?<RateLine data={perf.data.series} height={240} />:<EmptyState title="No matching runs yet" />}</Card>
 </>;
}

export default function Analytics() {
 const [tab, setTab] = useState('dashboard');
 return <><PageHeader eyebrow="Insights" title="Financial analytics" subtitle="Understand actual activity across banks, accounts and currencies." /><Tabs value={tab} onChange={setTab} tabs={[{value:'dashboard',label:'Financial dashboard'},{value:'converted',label:'Exchange-rate reporting'}]} /><div className="mt-4">{tab === 'dashboard' ? <FinancialWorkbench mode="analytics" /> : <ExchangeRateReporting />}</div></>;
}
