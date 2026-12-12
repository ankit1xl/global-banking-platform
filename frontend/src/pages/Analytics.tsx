import { FinancialWorkbench } from '@/features/analytics/FinancialWorkbench';
import { MetricCard, Notice, PageHeader, SectionHeader, Tabs } from '@/components/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, RefreshCw, Wallet, Activity, Scale } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Checkbox, Select } from '@/components/ui/primitives';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { BalanceArea, Donut, FlowBars, HBars, RateLine, useChartTheme } from '@/features/charts/Charts';
import { analyticsApi } from '@/services/api';
import { money, dateTime } from '@/utils/format';

function AttentionLink({ to, count, label, hint }: { to: string; count: React.ReactNode; label: string; hint: string }) {
  return <Link to={to} className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/60 p-3 transition-colors hover:border-line-strong hover:bg-surface-2">
    <span className="min-w-0 flex-1"><span className="block text-sm text-ink"><strong className="num">{count}</strong> {label}</span><span className="block text-xs text-muted">{hint}</span></span>
    <ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden /></Link>;
}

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
 const chart=useChartTheme();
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
 const loading=queries.some(q=>q.isLoading);
 const headline=flowUnavailable?'Choose a currency or add exchange rates':!flow.data?'Loading your bank activity':inflow>outflow?'More money came in than went out':outflow>inflow?'More money went out than came in':'Money in and out are level';
 return <div className="space-y-4">
  <Card padded={false}>
   <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
    <div className="min-w-0"><h2 className="text-[15px] font-semibold text-ink">Exchange-rate reporting</h2><p className="text-[13px] text-muted">Recorded bank balances, money movement and checks that need your attention, converted with dated exchange rates.</p></div>
    <div className="flex flex-wrap items-center gap-2">
     <label className="flex items-center gap-2 text-[13px] text-ink"><Checkbox label="Include demo data" checked={includeDemo} onChange={setIncludeDemo} />Include demo data</label>
     <Select className="w-full sm:w-auto sm:max-w-64" aria-label="Analytics currency" value={currency} onChange={e=>setCurrency(e.target.value)}><option value="">Organisation reporting currency</option>{currencies.map(c=><option key={c} value={c}>{c} view</option>)}</Select>
     <Select className="w-full sm:w-auto" aria-label="Analytics period" value={days} onChange={e=>setDays(Number(e.target.value))}>{[14,30,60,90,180,365].map(d=><option key={d} value={d}>Last {d} days</option>)}</Select>
     <Button variant="outline" icon={<RefreshCw className="h-4 w-4" />} loading={loading&&!!summary.data} onClick={()=>queries.forEach(q=>q.refetch())}>Refresh</Button>
    </div>
   </div>
  </Card>
  {errors&&<Card><ErrorState error={errors.error} onRetry={()=>queries.forEach(q=>q.refetch())} /></Card>}
  <div className="relative overflow-hidden rounded-xl border border-brand-800/40 bg-gradient-to-br from-brand-900 via-brand-800 to-brand-700 p-5 sm:p-6 text-white shadow-raised">
   <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/5 blur-2xl" aria-hidden />
   <div className="relative flex flex-wrap items-start justify-between gap-5">
    <div className="min-w-0"><span className="eyebrow !text-brand-200">Your money at a glance · {ccy??'Loading currency'}</span>
     <h2 className="mt-2 text-xl sm:text-2xl font-semibold tracking-tight">{headline}</h2>
     <p className="mt-2 max-w-2xl text-sm text-brand-100/90 leading-relaxed">{flowUnavailable?'Some amounts cannot be converted. Choose the original currency above or record an exchange rate on Balances.':flow.data?`${moneyValue(inflow)} received and ${moneyValue(outflow)} spent over ${days} days. These are recorded transactions, not a forecast.`:'Your saved records are being loaded.'}</p></div>
    <Activity className="hidden sm:block h-10 w-10 text-brand-200/70" aria-hidden />
   </div>
   <div className="relative mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-brand-100/90">
    <span className="num">{summary.data?.total_accounts??'...'} accounts</span><span className="num">{summary.data?.pending_statements??'...'} statements waiting for processing</span>
    <span>Updated {summary.dataUpdatedAt?dateTime(new Date(summary.dataUpdatedAt).toISOString()):'...'}</span>{(summary.data?.demo_accounts??0)>0&&<Badge tone="warning">Includes demo accounts</Badge>}
   </div>
  </div>
  {missing.length>0&&<Notice tone="warning" title="Missing exchange rates" action={<Link className="link text-[13px]" to="/balances">Review balances and rates</Link>}>Missing rates for {missing.join(', ')}. These amounts are excluded from converted totals. You can select the original currency above without changing organisation settings.</Notice>}
  <div className="grid grid-cols-1 xs:grid-cols-2 xl:grid-cols-4 gap-4">
   <MetricCard label="Last reported balance" value={moneyValue(summary.data?.reported_balance.total_reporting)} sub="Latest available source per account; check source dates" icon={<Wallet />} tone="brand" loading={!summary.data&&summary.isLoading} />
   <MetricCard label="Money in" value={flow.data&&!flowUnavailable?moneyValue(inflow):'Not available'} sub={`Credits · last ${days} days`} icon={<ArrowDownLeft />} tone="olive" loading={flow.isLoading} />
   <MetricCard label="Money out" value={flow.data&&!flowUnavailable?moneyValue(outflow):'Not available'} sub={`Debits · last ${days} days`} icon={<ArrowUpRight />} tone="accent" loading={flow.isLoading} />
   <MetricCard label="Net movement" value={flow.data&&!flowUnavailable?moneyValue(inflow-outflow):'Not available'} sub="Money in minus money out" icon={<Scale />} tone={inflow>=outflow?'olive':'amber'} loading={flow.isLoading} />
  </div>
  <SectionHeader title="Money movement" className="pt-2" />
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
   <Card className="lg:col-span-2 min-w-0"><CardHeader title="Money in vs money out" subtitle={`Daily recorded movement · ${days} days`} />{flowUnavailable?<EmptyState title="Conversion unavailable" body="Select the bank currency or record an exchange rate." />:flow.data?<FlowBars data={flows} currency={ccy!} height={300} />:<EmptyState title="Loading activity" />}</Card>
   <Card className="min-w-0"><CardHeader title="How money moved" subtitle="Share of money received and spent" />{flow.data&&!flowUnavailable&&(inflow>0||outflow>0)?<Donut data={[{name:'Money in',value:inflow,colour:chart.positive},{name:'Money out',value:outflow,colour:chart.primary}]} currency={ccy!} height={220} />:<EmptyState title="No comparable movement" />}<p className="mt-3 text-[13px] text-muted">Average spending per day: <span className="num text-ink">{flow.data&&!flowUnavailable?moneyValue(outflow/days):'Not available'}</span></p></Card>
   <Card className="lg:col-span-2 min-w-0"><CardHeader title="Recorded balance trend" subtitle={hist.data?.basis} />{hist.data?.series.some(d=>d.balance!==null)?<BalanceArea data={hist.data.series} currency={ccy!} height={280} />:<EmptyState title="No comparable balance history" body="A verified statement with running balances or an exchange rate may be needed." />}</Card>
   <Card className="min-w-0"><CardHeader title="What needs attention" /><div className="space-y-2.5">
    <AttentionLink to="/statements" count={summary.data?.pending_statements??'...'} label="statements waiting to process" hint="Unlock or review the source document" />
    <AttentionLink to="/reconciliation" count={summary.data?.reconciliation.suggested??'...'} label="suggested matches" hint="Confirm or reject proposed pairs" />
    <Link to="/audit-logs#mail-activity" className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/60 p-3 transition-colors hover:border-line-strong hover:bg-surface-2"><span className="min-w-0 flex-1"><span className="block text-sm text-ink">Email setup &amp; delivery history</span><span className="block text-xs text-muted">SMTP accepted, failed, pending and skipped</span></span><ArrowRight className="h-4 w-4 shrink-0 text-muted" aria-hidden /></Link>
   </div></Card>
  </div>
  <SectionHeader title="Spending & exposure" className="pt-2" />
  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
   <Card className="min-w-0"><CardHeader title="Where spending went" subtitle="Recorded debits · last 30 days" />{spending.length?<Donut data={spending.map(c=>({name:c.name,value:c.debits,colour:c.colour}))} currency={ccy!} />:<EmptyState title="No comparable spending categories" />}{top&&<p className="text-[13px] text-muted mt-3">Largest category: <strong className="text-ink">{top.name}</strong> · <span className="num">{moneyValue(top.debits)}</span>. <Link className="link" to="/transactions">Review transactions</Link></p>}</Card>
   <Card className="lg:col-span-2 min-w-0"><CardHeader title="Spending by category" subtitle="Last 30 days; categorise transactions to improve this view" />{spending.length?<HBars data={spending.map(c=>({name:c.name,value:c.debits,colour:c.colour}))} currency={ccy!} height={280} />:<EmptyState title="No category totals available" />}</Card>
   <Card className="min-w-0"><CardHeader title="Balance by bank" subtitle="Positive reported balances; source dates can differ" />{dist.data?.banks.some(b=>b.value>0)?<Donut data={dist.data.banks.filter(b=>b.value>0)} currency={ccy!} />:<EmptyState title="No positive converted balances" />}{dist.data?.banks.some(b=>b.value<0)&&<p className="mt-3 text-xs text-muted">Negative balances are excluded from the donut. Review them on Balances.</p>}</Card>
   <Card className="min-w-0"><CardHeader title="Currency exposure" subtitle={`Converted to ${ccy??'reporting currency'}`} />{dist.data?.currencies.some(c=>c.converted!==null&&c.converted>0)?<Donut data={dist.data.currencies.filter(c=>c.converted!==null&&c.converted>0).map(c=>({name:c.currency,value:c.converted!}))} currency={ccy!} />:<EmptyState title="No positive converted exposure" />}</Card>
   <Card className="min-w-0"><CardHeader title="Monthly activity" subtitle="Recorded credits and debits over 12 months" />{monthly.data?.series.length&&!monthly.data.fx_missing?.length?<FlowBars data={monthly.data.series} currency={ccy!} xKey="month" inKey="credits" outKey="debits" height={240} />:<EmptyState title="No comparable monthly totals" />}</Card>
  </div>
  <Card className="min-w-0"><CardHeader title="Cash-book matching performance" subtitle="12 weeks. Statement-only checks are excluded from the match-rate denominator. Repeat runs remain separate history." />{perf.data?.series.length?<RateLine data={perf.data.series} height={240} />:<EmptyState title="No matching runs yet" />}</Card>
 </div>;
}

export default function Analytics() {
 const [tab, setTab] = useState('dashboard');
 return <><PageHeader title="Financial analytics" subtitle="Understand actual activity across banks, accounts and currencies." />
  <Tabs value={tab} onChange={setTab} tabs={[{value:'dashboard',label:'Financial dashboard'},{value:'converted',label:'Exchange-rate reporting'}]} />
  <div className="mt-5">{tab === 'dashboard' ? <FinancialWorkbench mode="analytics" /> : <ExchangeRateReporting />}</div></>;
}
