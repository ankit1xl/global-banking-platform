"""Self-contained animated HTML rendering of an expense report.

The file embeds the same verified preview facts that back the in-app preview and the PDF/XLSX/CSV
exports. It loads no external scripts, fonts or styles, so it opens offline and attaches to email.
All report text is HTML-escaped by the browser-side renderer (textContent only) and the embedded
JSON escapes "</" so a description can never break out of the data block.
"""
from __future__ import annotations

import json
from html import escape

CSS = """
:root{--ink:#111322;--muted:#6b6f80;--line:#e6e7ee;--surface:#fff;--canvas:#f5f6fa;--brand:#2B296E;--brand2:#4B479A;--olive:#7A8C2C;--sky:#0EA5E9}
@media (prefers-color-scheme:dark){:root{--ink:#eef0f6;--muted:#9a9eb3;--line:#2a2d3d;--surface:#171a27;--canvas:#0f111a}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--canvas);color:var(--ink);line-height:1.45}
.wrap{max-width:1180px;margin:0 auto;padding:24px 20px 64px}
.hero{position:relative;overflow:hidden;border-radius:28px;padding:36px;color:#fff;background:linear-gradient(135deg,#0b0d1f 0%,#17163E 40%,#2B296E 75%,#4B479A 100%)}
.hero:before,.hero:after{content:"";position:absolute;border-radius:50%;filter:blur(40px);opacity:.45;animation:float 14s ease-in-out infinite}
.hero:before{width:380px;height:380px;background:#0EA5E9;right:-120px;top:-160px}
.hero:after{width:300px;height:300px;background:#A9BE4C;left:-100px;bottom:-180px;animation-delay:-7s}
@keyframes float{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(24px) scale(1.08)}}
.hero>*{position:relative}
.eyebrow{font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#C4C2E7;font-weight:600}
h1{font-size:clamp(24px,3.4vw,38px);margin:10px 0 6px;letter-spacing:-.02em}
.sub{color:#E2E1F3;font-size:14px;margin:0}.fine{color:#C4C2E7;font-size:12px;margin-top:4px}
.badge{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.18);border-radius:999px;padding:4px 10px;font-size:11px;font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:28px}
.kpi{background:rgba(255,255,255,.10);backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.16);border-radius:18px;padding:16px;opacity:0;transform:translateY(14px);animation:rise .7s cubic-bezier(.2,.7,.2,1) forwards}
.kpi:nth-child(2){animation-delay:.1s}.kpi:nth-child(3){animation-delay:.2s}.kpi:nth-child(4){animation-delay:.3s}
.kpi .l{font-size:11px;text-transform:uppercase;letter-spacing:.12em;color:#C4C2E7}.kpi .v{font-size:28px;font-weight:650;font-variant-numeric:tabular-nums;margin-top:4px}.kpi .s{font-size:12px;color:#E2E1F3;margin-top:8px}
@keyframes rise{to{opacity:1;transform:none}}
nav.toc{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 6px}nav.toc a{font-size:12px;color:var(--muted);text-decoration:none;border:1px solid var(--line);border-radius:999px;padding:5px 11px;background:var(--surface)}nav.toc a:hover{color:var(--brand);border-color:var(--brand2)}
.grid{display:grid;gap:16px;margin-top:16px}@media(min-width:960px){.grid.c2{grid-template-columns:1fr 1fr}.grid.c32{grid-template-columns:3fr 2fr}}
.card{background:var(--surface);border:1px solid var(--line);border-radius:20px;padding:20px;box-shadow:0 1px 2px rgba(17,19,34,.04)}
.reveal{opacity:0;transform:translateY(18px);transition:opacity .7s ease,transform .7s cubic-bezier(.2,.7,.2,1)}.reveal.in{opacity:1;transform:none}
h2{font-size:16px;margin:0 0 2px;letter-spacing:-.01em}.hint{font-size:12px;color:var(--muted);margin:0 0 14px}
.cur{font-size:12px;font-weight:700;color:var(--muted);margin:14px 0 8px;text-transform:uppercase;letter-spacing:.08em}
.bars{display:grid;gap:9px}.bar{display:grid;grid-template-columns:minmax(90px,160px) 1fr auto;gap:10px;align-items:center;font-size:13px}
.bar .lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bar .trk{height:12px;background:var(--canvas);border-radius:999px;overflow:hidden}
.bar .fill{height:100%;width:0;border-radius:999px;transition:width 1.1s cubic-bezier(.2,.7,.2,1)}.bar .amt{font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--muted)}
.donut{display:flex;gap:18px;align-items:center;flex-wrap:wrap}.donut svg{width:170px;height:170px;transform:rotate(-90deg)}.donut circle{fill:none;stroke-width:22;stroke-dasharray:0 1000;transition:stroke-dasharray 1.2s cubic-bezier(.2,.7,.2,1)}
.legend{display:grid;gap:6px;font-size:12px;min-width:160px}.legend div{display:flex;align-items:center;gap:8px}.legend i{width:10px;height:10px;border-radius:50%;display:inline-block}.legend b{margin-left:auto;font-variant-numeric:tabular-nums;font-weight:600}
.line svg{width:100%;height:220px;overflow:visible}.line path.l{fill:none;stroke:var(--brand);stroke-width:2.5;stroke-dasharray:3000;stroke-dashoffset:3000;transition:stroke-dashoffset 1.8s ease-out}.line.in path.l{stroke-dashoffset:0}.line path.a{fill:url(#g);opacity:0;transition:opacity 1.2s .6s}.line.in path.a{opacity:1}
.line circle{fill:var(--brand);stroke:var(--surface);stroke-width:2;opacity:0;transition:opacity .4s}.line.in circle{opacity:1}.line text{font-size:10px;fill:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);font-weight:600;padding:8px 10px;border-bottom:1px solid var(--line)}
td{padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}tr:hover td{background:var(--canvas)}
.pill{display:inline-block;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600;background:#F1F1FA;color:#2B296E}.pill.ok{background:#ECF1D3;color:#5D6B24}.pill.warn{background:#FEF3C7;color:#92400E}
.small{font-size:12px;color:var(--muted)}.tbl{overflow:auto;max-height:560px}
.more{margin-top:10px;padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--brand);font-weight:600;cursor:pointer}
footer{margin-top:28px;font-size:12px;color:var(--muted);text-align:center}
@media print{body{background:#fff}.hero{border-radius:0;color:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}.reveal{opacity:1!important;transform:none!important}.tbl{max-height:none}nav.toc,.more{display:none}}
@media (prefers-reduced-motion:reduce){*{animation-duration:.01ms!important;transition-duration:.01ms!important}}
"""

JS = r"""
const D=JSON.parse(document.getElementById('data').textContent);
const P=['#2B296E','#4B479A','#7A8C2C','#0EA5E9','#A9BE4C','#9B98D3','#5D6B24','#38BDF8','#C4C2E7','#D9E3A8'];
const fmt=(v,c)=>{try{return new Intl.NumberFormat('en-GB',{style:'currency',currency:c}).format(Number(v))}catch(e){return Number(v).toFixed(2)+' '+c}};
const fdate=s=>{const d=new Date(s);return isNaN(d)?s:d.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'})};
const el=(t,cls,txt)=>{const e=document.createElement(t);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e};
const curs=[...new Set(D.metrics.map(m=>m.currency))];
const by=rows=>rows.reduce((a,r)=>((a[r.currency]??=[]).push(r),a),{});
function countUp(node,target,c){const t0=performance.now(),dur=1300;const step=now=>{const k=Math.min(1,(now-t0)/dur),e=1-Math.pow(1-k,3);node.textContent=fmt(target*e,c);if(k<1)requestAnimationFrame(step)};requestAnimationFrame(step)}
// KPI tiles
const kp=document.getElementById('kpis');
D.metrics.forEach(m=>{const k=el('div','kpi');k.append(el('div','l','Net expenditure · '+m.currency));const v=el('div','v','0');k.append(v);k.append(el('div','s',`Gross ${fmt(m.gross,m.currency)} · Refunds ${fmt(m.refunds,m.currency)} · ${m.transactions} txn`));kp.append(k);setTimeout(()=>countUp(v,Number(m.expenditure),m.currency),200)});
if(!D.metrics.length){const k=el('div','kpi');k.append(el('div','s','No verified expenditure in this period and scope.'));kp.append(k)}
// Bars
function bars(host,rows){const g=by(rows);curs.forEach(c=>{const list=(g[c]||[]).slice().sort((a,b)=>Number(b.amount)-Number(a.amount));if(!list.length)return;host.append(el('div','cur',c));const max=Math.max(...list.map(r=>Number(r.amount)),0.01);const box=el('div','bars');list.forEach((r,i)=>{const b=el('div','bar');b.append(el('span','lbl',r.label));const trk=el('div','trk');const f=el('div','fill');f.style.background=P[i%P.length];f.dataset.w=(Number(r.amount)/max*100).toFixed(1);trk.append(f);b.append(trk);b.append(el('span','amt',fmt(r.amount,c)));box.append(b)});host.append(box)})}
bars(document.getElementById('bars'),D.breakdown.rows);
// Donut
function donut(host,rows){const g=by(rows);curs.forEach(c=>{const list=(g[c]||[]).filter(r=>Number(r.amount)>0).sort((a,b)=>Number(b.amount)-Number(a.amount));if(!list.length)return;host.append(el('div','cur',c));const total=list.reduce((s,r)=>s+Number(r.amount),0);const w=el('div','donut');const ns='http://www.w3.org/2000/svg';const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 120 120');const R=48,C=2*Math.PI*R;let off=0;const leg=el('div','legend');list.forEach((r,i)=>{const ci=document.createElementNS(ns,'circle');ci.setAttribute('cx',60);ci.setAttribute('cy',60);ci.setAttribute('r',R);ci.setAttribute('stroke',P[i%P.length]);const len=Number(r.amount)/total*C;ci.dataset.dash=`${len} ${C-len}`;ci.setAttribute('stroke-dashoffset',String(-off));off+=len;svg.append(ci);const li=el('div');const dot=el('i');dot.style.background=P[i%P.length];li.append(dot,el('span','',r.label),el('b','',(Number(r.amount)/total*100).toFixed(1)+'%'));leg.append(li)});w.append(svg,leg);host.append(w)})}
donut(document.getElementById('donut'),D.categories);
// Monthly line
function line(host,rows){const g=by(rows.map(r=>({label:r.month,currency:r.currency,amount:r.amount})));curs.forEach(c=>{const list=g[c]||[];if(list.length<1)return;host.append(el('div','cur',c));const ns='http://www.w3.org/2000/svg';const W=700,H=220,pl=56,pr=16,pt=16,pb=30;const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox',`0 0 ${W} ${H}`);const wrap=el('div','line');const max=Math.max(...list.map(r=>Number(r.amount)),0.01);const x=i=>pl+(list.length===1?(W-pl-pr)/2:i*(W-pl-pr)/(list.length-1));const y=v=>pt+(H-pt-pb)*(1-Number(v)/max);
const defs=document.createElementNS(ns,'defs');defs.innerHTML='<linearGradient id="g" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#4B479A" stop-opacity=".35"/><stop offset="1" stop-color="#4B479A" stop-opacity="0"/></linearGradient>';svg.append(defs);
[0,.5,1].forEach(k=>{const gy=pt+(H-pt-pb)*k;const l=document.createElementNS(ns,'line');l.setAttribute('x1',pl);l.setAttribute('x2',W-pr);l.setAttribute('y1',gy);l.setAttribute('y2',gy);l.setAttribute('stroke','var(--line)');l.setAttribute('stroke-dasharray','3 3');svg.append(l);const t=document.createElementNS(ns,'text');t.setAttribute('x',pl-6);t.setAttribute('y',gy+3);t.setAttribute('text-anchor','end');t.textContent=new Intl.NumberFormat('en-GB',{notation:'compact',maximumFractionDigits:1}).format(max*(1-k));svg.append(t)});
const pts=list.map((r,i)=>[x(i),y(r.amount)]);const d=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');const area=document.createElementNS(ns,'path');area.setAttribute('class','a');area.setAttribute('d',d+` L${pts[pts.length-1][0].toFixed(1)} ${H-pb} L${pts[0][0].toFixed(1)} ${H-pb} Z`);svg.append(area);const path=document.createElementNS(ns,'path');path.setAttribute('class','l');path.setAttribute('d',d);svg.append(path);
list.forEach((r,i)=>{const ci=document.createElementNS(ns,'circle');ci.setAttribute('cx',x(i));ci.setAttribute('cy',y(r.amount));ci.setAttribute('r',4.5);ci.style.transitionDelay=(0.3+i*0.12)+'s';const tt=document.createElementNS(ns,'title');tt.textContent=`${r.label}: ${fmt(r.amount,c)}`;ci.append(tt);svg.append(ci);const t=document.createElementNS(ns,'text');t.setAttribute('x',x(i));t.setAttribute('y',H-10);t.setAttribute('text-anchor','middle');t.textContent=r.label;svg.append(t)});
wrap.append(svg);host.append(wrap)})}
line(document.getElementById('trend'),D.monthly);
// Tables
function table(host,cols,rows,limit){const t=el('table');const th=el('thead');const tr=el('tr');cols.forEach(c=>tr.append(el('th','',c.h)));th.append(tr);t.append(th);const tb=el('tbody');const render=(from,to)=>rows.slice(from,to).forEach(r=>{const x=el('tr');cols.forEach(c=>{const td=el('td',c.n?'n':'');const v=c.f(r);if(v instanceof Node)td.append(v);else td.textContent=v;x.append(td)});tb.append(x)});let shown=Math.min(limit||rows.length,rows.length);render(0,shown);t.append(tb);host.append(t);if(shown<rows.length){const b=el('button','more',`Show ${rows.length-shown} more rows`);b.onclick=()=>{render(shown,rows.length);shown=rows.length;b.remove()};host.append(b)}if(!rows.length)host.append(el('p','small','Nothing to show.'))}
const pill=(txt,cls)=>el('span','pill'+(cls?' '+cls:''),txt);
if(D.budgets.length){document.getElementById('budgets-card').hidden=false;table(document.getElementById('budgets'),[{h:'Budget',f:b=>b.name},{h:'Month',f:b=>b.month},{h:'Limit',n:1,f:b=>fmt(b.amount,b.currency)},{h:'Actual',n:1,f:b=>fmt(b.actual,b.currency)},{h:'Remaining',n:1,f:b=>pill(fmt(b.remaining,b.currency),Number(b.remaining)<0?'warn':'ok')}],D.budgets)}
table(document.getElementById('largest'),[{h:'Transaction',f:r=>{const d=el('div');d.append(el('div','',r.description),el('div','small',`${r.bank} · ${r.account} · ${fdate(r.date)}`));return d}},{h:'Category',f:r=>pill(r.category)},{h:'Debit',n:1,f:r=>fmt(r.debit,r.currency)}],D.largest);
table(document.getElementById('coverage'),[{h:'Bank / account',f:r=>{const d=el('div');d.append(el('div','',r.bank),el('div','small',r.account));return d}},{h:'Days',n:1,f:r=>`${r.covered_statement_days} / ${r.requested_days}`},{h:'Coverage',f:r=>pill(r.complete_statement_coverage?'Complete':'Partial / unknown',r.complete_statement_coverage?'ok':'warn')}],D.coverage);
document.getElementById('details-hint').textContent=D.details.length<D.transaction_count?`Showing the first ${D.details.length} of ${D.transaction_count} records; the export file holds the complete list.`:`${D.transaction_count} record(s) with source references.`;
table(document.getElementById('details'),[{h:'Date',f:r=>fdate(r.date)},{h:'Description',f:r=>{const d=el('div');d.append(el('div','',r.description),el('div','small',`${r.bank} · ${r.account}${r.reference?' · Ref '+r.reference:''}`));return d}},{h:'Category',f:r=>r.category},{h:'Source',f:r=>el('span','small',r.source||'')},{h:'Debit',n:1,f:r=>fmt(r.debit,r.currency)}],D.details,100);
document.getElementById('filters').textContent='Filters: '+JSON.stringify(D.filters);
// Reveal on scroll + start chart animations when visible
const io=new IntersectionObserver(es=>es.forEach(e=>{if(!e.isIntersecting)return;e.target.classList.add('in');e.target.querySelectorAll('.fill').forEach(f=>f.style.width=f.dataset.w+'%');e.target.querySelectorAll('.donut circle').forEach(c=>c.style.strokeDasharray=c.dataset.dash);e.target.querySelectorAll('.line').forEach(l=>l.classList.add('in'));io.unobserve(e.target)}),{threshold:.15});
document.querySelectorAll('.reveal').forEach(n=>io.observe(n));
"""


def render_expense_html(preview: dict) -> bytes:
    data = json.dumps(preview, default=str).replace("</", "<\\/")
    title = escape(preview["title"])
    period = f"{escape(str(preview['date_from']))} – {escape(str(preview['date_to']))}"
    html = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">
<title>{title}</title><style>{CSS}</style></head>
<body><div class="wrap">
<header class="hero"><span class="badge">● Verified bank records</span><p class="eyebrow" style="margin-top:14px">Expense report · {escape(preview['kind'])}</p><h1>{title}</h1>
<p class="sub">{period} · {int(preview['account_count'])} account(s) · {int(preview['transaction_count'])} debit transaction(s)</p>
<p class="fine">Generated {escape(str(preview['generated_at']))} · Original currencies, no assumed conversion</p>
<div class="kpis" id="kpis"></div></header>
<nav class="toc"><a href="#spend">Spending</a><a href="#mix">Category mix</a><a href="#trend">Trend</a><a href="#largest">Largest</a><a href="#coverage">Coverage</a><a href="#details">Details</a></nav>
<div class="grid c32"><section class="card reveal" id="spend"><h2>Spending by {escape({'banks':'bank','accounts':'account'}.get(preview['breakdown']['group'],'category'))}</h2><p class="hint">Gross debit totals, one chart per currency.</p><div id="bars"></div></section>
<section class="card reveal" id="mix"><h2>Category mix</h2><p class="hint">Share of gross expenditure by category.</p><div id="donut"></div></section></div>
<section class="card reveal" style="margin-top:16px"><h2>Monthly trend</h2><p class="hint">Selected expenditure per calendar month within the report period.</p><div id="trend"></div></section>
<section class="card reveal" id="budgets-card" style="margin-top:16px" hidden><h2>Budget versus actual</h2><p class="hint">Current calendar month budgets in the report's account scope.</p><div class="tbl" id="budgets"></div></section>
<div class="grid c2"><section class="card reveal" id="largest-card"><h2 id="largest-h">Largest expenses</h2><p class="hint">Top recorded debits within each currency.</p><div class="tbl" id="largest"></div></section>
<section class="card reveal" id="coverage-card"><h2>Statement coverage</h2><p class="hint">Approved statement days versus requested days. Provider counts do not prove continuous coverage.</p><div class="tbl" id="coverage"></div></section></div>
<section class="card reveal" style="margin-top:16px" id="details-card"><h2>Expense source details</h2><p class="hint" id="details-hint"></p><div class="tbl" id="details"></div></section>
<section class="card reveal" style="margin-top:16px"><h2>How these figures were produced</h2><p class="small">{escape(preview['notice'])}</p><p class="small" id="filters"></p></section>
<footer>Generated by the Global Banking Platform expense module. This file contains verified financial records; share it only with intended recipients.</footer>
</div>
<script type="application/json" id="data">{data}</script>
<script>{JS}</script></body></html>"""
    return html.encode("utf-8")
