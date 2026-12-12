"""Verified expense facts and editable overlays, with no bank transaction mutation."""
import calendar
import re
import uuid
from collections import defaultdict
from datetime import UTC,date,datetime,timedelta
from decimal import Decimal
from statistics import median
from zoneinfo import ZoneInfo
from pydantic import BaseModel,ConfigDict,Field,model_validator
from sqlalchemy import select,func
from sqlalchemy.dialects.postgresql import insert
from app.core.errors import ValidationFailed,NotFound,Forbidden
from app.models import BankAccount,Transaction,TransactionCategory,Statement,Organization,ExpenseAssignment

DEFAULT_CATEGORIES={
 'Shopping':['amazon','shopping','mall','store'], 'Food & Dining':['restaurant','cafe','dining','food','swiggy','zomato'],
 'Groceries':['grocery','groceries','supermarket','carrefour','lulu'], 'Travel':['hotel','airline','flight','booking'],
 'Transport':['uber','careem','taxi','metro','fuel','petrol'], 'Rent':['rent','lease'],
 'Bills & Utilities':['electricity','utility','utilities','dewa','etisalat','broadband'], 'Healthcare':['hospital','clinic','pharmacy','medical'],
 'Education':['school','college','tuition','education'], 'Entertainment':['cinema','theatre','entertainment'],
 'Subscriptions':['netflix','spotify','subscription','adobe'], 'Business Expenses':['office','software','business'],
 'Insurance':['insurance','premium'], 'Taxes':['tax','vat','gst'], 'Transfers':['transfer','remittance'],
 'Cash Withdrawal':['atm','cash withdrawal'], 'Other':[]}

class ExpenseFilters(BaseModel):
    model_config=ConfigDict(extra='forbid')
    month:int|None=Field(None,ge=1,le=12)
    year:int|None=Field(None,ge=2000,le=2100)
    date_from:date|None=None
    date_to:date|None=None
    bank_id:uuid.UUID|None=None
    account_id:uuid.UUID|None=None
    currency:str|None=Field(None,pattern='^[A-Z]{3}$')
    category_id:uuid.UUID|None=None
    include_internal:bool=False
    net_refunds:bool=False
    search:str=Field('',max_length=200)
    page:int=Field(1,ge=1)
    page_size:int=Field(25,ge=1,le=200)
    include_credits:bool=False
    @model_validator(mode='after')
    def period_valid(self):
        if self.date_from and self.date_to and self.date_to<self.date_from:raise ValueError('To date must not be before From date')
        return self

def today_for(db,tenant):
    org=db.get(Organization,tenant)
    try:return datetime.now(ZoneInfo(org.timezone or 'UTC')).date()
    except (ValueError,KeyError):return datetime.now(UTC).date()

def month_period(year,month):
    return date(year,month,1),date(year,month,calendar.monthrange(year,month)[1])

def previous_month(d):
    return (d.replace(day=1)-timedelta(days=1)).replace(day=1)

def period(f,today):
    start,end=month_period(f.year or today.year,f.month or today.month)
    if f.year and f.month is None:start,end=date(f.year,1,1),date(f.year,12,31)
    start=f.date_from or start;end=f.date_to or end
    if end<start:raise ValidationFailed('To date must not be before From date')
    if (end-start).days>366*5:raise ValidationFailed('Choose a reporting period of five years or less')
    return start,end

def ensure_categories(db,tenant):
    for name,keywords in DEFAULT_CATEGORIES.items():
        db.execute(insert(TransactionCategory).values(id=uuid.uuid4(),tenant_id=tenant,name=name,colour='#2563EB',keywords=keywords,direction='debit',priority=100)
            .on_conflict_do_nothing(index_elements=['tenant_id','name']))
    db.flush()

def category_rows(db,tenant):
    return list(db.scalars(select(TransactionCategory).where(TransactionCategory.tenant_id==tenant).order_by(TransactionCategory.name)))

def permitted_accounts(db,tenant):
    return list(db.scalars(select(BankAccount).where(BankAccount.tenant_id==tenant,BankAccount.deleted_at.is_(None),BankAccount.is_demo.is_(False)).order_by(BankAccount.nickname)))

def scope_ids(db,tenant,ids):
    allowed={str(a.id) for a in permitted_accounts(db,tenant)}
    if not set(ids).issubset(allowed):raise Forbidden('Your account access does not cover this expense scope')
    return allowed

def dataset(db,tenant,f,account_ids=None,matching_account_ids=None):
    today=today_for(db,tenant);start,end=period(f,today)
    accounts=permitted_accounts(db,tenant)
    if matching_account_ids is not None:accounts=[a for a in accounts if str(a.id) in set(matching_account_ids)]
    # Transfer matching is limited to accessible own accounts, independently of bank/account filters.
    own_ids=[a.id for a in accounts]
    oldest=min(start,date(today.year,1,1),date(start.year-1,start.month,1),previous_month(start),date(today.year-1,1,1))-timedelta(days=4)
    latest=max(end,today)+timedelta(days=4)
    transactions=list(db.scalars(select(Transaction).where(Transaction.tenant_id==tenant,Transaction.account_id.in_(own_ids),
        Transaction.booking_date>=oldest,Transaction.booking_date<=latest,Transaction.is_demo.is_(False)).order_by(Transaction.booking_date,Transaction.id).limit(50001)))
    if len(transactions)>50000:raise ValidationFailed('This scope contains over 50,000 records. Narrow the account or reporting range before analysis.')
    statements=list(db.scalars(select(Statement).where(Statement.tenant_id==tenant,Statement.account_id.in_(own_ids))))
    approved={s.id for s in statements if s.processing_status in ('processed','processed_with_warnings') and s.arithmetic_valid is True}
    overlays={a.transaction_id:a for a in db.scalars(select(ExpenseAssignment).where(ExpenseAssignment.tenant_id==tenant,ExpenseAssignment.account_id.in_(own_ids)))}
    account_map={a.id:a for a in accounts};categories={c.id:c.name for c in category_rows(db,tenant)}
    verified=lambda t:(t.source=='provider' and (not account_map[t.account_id].connection or account_map[t.account_id].connection.environment not in ('sandbox','demo'))) or t.statement_id in approved
    eligible=[t for t in transactions if verified(t) and not (overlays.get(t.id) and overlays[t.id].duplicate_of_id)]
    refs=defaultdict(list);debit_refs=defaultdict(list)
    for t in eligible:
        ref=re.sub(r'[^A-Z0-9]','',(t.reference or '').upper())
        if len(ref)<6:continue
        if t.credit>0 and t.debit==0:refs[(ref,t.credit,t.currency)].append(t)
        if t.debit>0 and t.credit==0:debit_refs[(ref,t.debit,t.currency)].append(t)
    selected=[a for a in accounts if (account_ids is None or str(a.id) in account_ids) and (not f.bank_id or a.institution_id==f.bank_id) and (not f.account_id or a.id==f.account_id) and (not f.currency or a.currency==f.currency)]
    selected_ids={a.id for a in selected};rows=[]
    for t in transactions:
        if t.account_id not in selected_ids:continue
        if f.currency and t.currency!=f.currency:continue
        if f.search and f.search.casefold() not in (t.description+' '+(t.reference or '')).casefold():continue
        a=account_map[t.account_id];o=overlays.get(t.id);category_id=o.category_id if o and o.category_id else t.category_id
        ref=re.sub(r'[^A-Z0-9]','',(t.reference or '').upper());key=(ref,t.debit,t.currency)
        matches=[c for c in refs.get(key,[]) if c.account_id!=t.account_id and abs((c.booking_date-t.booking_date).days)<=3]
        counterpart_debits=[d for d in debit_refs.get(key,[]) if abs((d.booking_date-t.booking_date).days)<=3]
        auto_internal=bool(t.debit>0 and len(matches)==1 and len(counterpart_debits)==1)
        internal=o.internal_transfer if o and o.internal_transfer is not None else auto_internal
        if f.category_id and category_id!=f.category_id:continue
        rows.append({'id':str(t.id),'account_id':str(a.id),'account':a.nickname,'bank_id':str(a.institution_id),'bank':a.institution.name,
            'masked_account':a.account_number_masked,'date':t.booking_date.isoformat(),'description':t.description,'reference':t.reference,
            'debit':str(t.debit),'credit':str(t.credit),'currency':t.currency,'category_id':str(category_id) if category_id else None,'category':categories.get(category_id,'Uncategorised'),
            'verified':verified(t),'statement_id':str(t.statement_id) if t.statement_id else None,'source':t.source,
            'internal_transfer':internal,'internal_transfer_override':o.internal_transfer if o else None,'transfer_evidence':'Unique matching own-account credit, reference, currency and amount within three days' if auto_internal else 'Manually reviewed' if o and o.internal_transfer is not None else None,
            'duplicate_of_id':str(o.duplicate_of_id) if o and o.duplicate_of_id else None,'duplicate_candidate':t.duplicate_suspect,
            'refund_of_id':str(o.refund_of_id) if o and o.refund_of_id else None,'recurring':bool(o and o.recurring),'subscription':bool(o and o.subscription),
            'suggestion':o.suggestion if o else {},'review_note':o.review_note if o else None})
    duplicate_groups=defaultdict(list)
    for row in rows:
        if row['verified'] and Decimal(row['debit'])>0:
            evidence=(row['reference'] or row['description']).casefold().strip()
            duplicate_groups[(row['account_id'],row['date'],row['debit'],row['currency'],evidence)].append(row)
    for items in duplicate_groups.values():
        if len(items)>1:
            for row in items:row['duplicate_candidate']=True
    return {'today':today,'start':start,'end':end,'accounts':selected,'rows':rows,'statements':statements,'account_ids':[str(a.id) for a in selected]}

def included(row,f):
    return row['verified'] and not row['duplicate_of_id'] and (f.include_internal or not row['internal_transfer'])

def amounts(rows,f,start,end):
    totals=defaultdict(lambda:{'gross':Decimal(0),'refunds':Decimal(0),'transactions':0,'pending_amount':Decimal(0),'pending_count':0,'internal_excluded':Decimal(0),'duplicates_excluded':0})
    for r in rows:
        if not start.isoformat()<=r['date']<=end.isoformat():continue
        v=totals[r['currency']];debit=Decimal(r['debit']);credit=Decimal(r['credit'])
        if not r['verified']:
            if debit>0:v['pending_amount']+=debit;v['pending_count']+=1
            continue
        if r['duplicate_of_id']:v['duplicates_excluded']+=int(debit>0);continue
        if r['internal_transfer'] and not f.include_internal:v['internal_excluded']+=debit;continue
        if debit>0:v['gross']+=debit;v['transactions']+=1
        if r['refund_of_id'] and credit>0:v['refunds']+=credit
    return {c:{**{k:str(v) if isinstance(v,Decimal) else v for k,v in values.items()},'net':str(values['gross']-values['refunds']),'expenditure':str(values['gross']-values['refunds'] if f.net_refunds else values['gross'])} for c,values in totals.items()}

def grouped(rows,f,key,start,end):
    groups=defaultdict(list)
    for r in rows:
        if start.isoformat()<=r['date']<=end.isoformat() and included(r,f) and Decimal(r['debit'])>0:groups[(r[key],r['currency'])].append(r)
    return [{'label':label,'currency':currency,'amount':str(sum((Decimal(r['debit']) for r in items),Decimal(0))),'transactions':len(items)} for (label,currency),items in sorted(groups.items())]

def recurring_candidates(rows,f):
    groups=defaultdict(list)
    for r in rows:
        if included(r,f) and Decimal(r['debit'])>0:
            key=(r['account_id'],r['currency'],re.sub(r'\d+','',r['description'].casefold()).strip())
            groups[key].append(r)
    output=[]
    for (_,currency,_),items in groups.items():
        if len(items)<3:continue
        items.sort(key=lambda r:r['date']);last=items[-6:]
        gaps=[(date.fromisoformat(b['date'])-date.fromisoformat(a['date'])).days for a,b in zip(last,last[1:])]
        values=[Decimal(r['debit']) for r in last];mid=median(values)
        if mid and max(abs(v-mid) for v in values)<=mid*Decimal('.1') and (all(26<=d<=35 for d in gaps) or all(6<=d<=8 for d in gaps)):
            output.append({'description':last[-1]['description'],'account':last[-1]['account'],'currency':currency,'amount':str(mid),'occurrences':len(items),'transaction_ids':[r['id'] for r in last],'status':'candidate','first_date':items[0]['date'],'last_date':last[-1]['date'],'cadence':'monthly' if gaps[-1]>8 else 'weekly'})
    return output

def facts(db,tenant,f,account_ids=None,matching_account_ids=None):
    data=dataset(db,tenant,f,account_ids,matching_account_ids);rows=data['rows'];today=data['today'];start,end=data['start'],data['end']
    current_start=today.replace(day=1);previous_start=previous_month(today);previous_end=current_start-timedelta(days=1)
    current=amounts(rows,f,current_start,today);previous=amounts(rows,f,previous_start,previous_end);ytd=amounts(rows,f,date(today.year,1,1),today);selected=amounts(rows,f,start,end)
    currencies=sorted(set(current)|set(previous)|set(ytd)|set(selected))
    metrics=[{'currency':c,'current_month':current.get(c,{}).get('expenditure','0'),'previous_month':previous.get(c,{}).get('expenditure','0'),
        'year_to_date':ytd.get(c,{}).get('expenditure','0'),'average_monthly':str(Decimal(ytd.get(c,{}).get('expenditure','0'))/today.month),**selected.get(c,{'gross':'0','refunds':'0','net':'0','expenditure':'0','transactions':0,'pending_amount':'0','pending_count':0,'internal_excluded':'0','duplicates_excluded':0})} for c in currencies]
    monthly=[]
    for month in range(1,13):
        ms,me=month_period(f.year or start.year,month)
        for currency,v in amounts(rows,f,ms,me).items():monthly.append({'month':ms.strftime('%Y-%m'),'currency':currency,'amount':v['expenditure'],'transactions':v['transactions']})
    categories=grouped(rows,f,'category',start,end);banks=grouped(rows,f,'bank',start,end);accounts=grouped(rows,f,'account',start,end)
    daily=grouped(rows,f,'date',start,end)
    weekly_rows=[{**r,'week':(date.fromisoformat(r['date'])-timedelta(days=date.fromisoformat(r['date']).weekday())).isoformat()} for r in rows]
    weekly=grouped(weekly_rows,f,'week',start,end)
    coverage=[]
    for a in data['accounts']:
        intervals=sorted((max(start,s.period_start),min(end,s.period_end)) for s in data['statements'] if s.account_id==a.id and s.period_start and s.period_end and s.period_start<=end and s.period_end>=start and s.arithmetic_valid and s.processing_status in ('processed','processed_with_warnings'))
        covered=0;cursor=start
        for left,right in intervals:
            if right>=cursor:covered+=(right-max(left,cursor)).days+1;cursor=right+timedelta(days=1)
        coverage.append({'account_id':str(a.id),'account':a.nickname,'bank':a.institution.name,'covered_statement_days':covered,'requested_days':(end-start).days+1,'complete_statement_coverage':covered>=(end-start).days+1,'provider_records':sum(r['source']=='provider' and r['account_id']==str(a.id) and start.isoformat()<=r['date']<=end.isoformat() for r in rows)})
    compare_start=start.replace(day=1);prior=previous_month(compare_start);last_year=date(compare_start.year-1,compare_start.month,1)
    incomplete=compare_start.year==today.year and compare_start.month==today.month
    day=today.day if incomplete else calendar.monthrange(compare_start.year,compare_start.month)[1]
    ce=date(compare_start.year,compare_start.month,day);pe=date(prior.year,prior.month,min(day,calendar.monthrange(prior.year,prior.month)[1]));ye=date(last_year.year,last_year.month,min(day,calendar.monthrange(last_year.year,last_year.month)[1]))
    cv=amounts(rows,f,compare_start,ce);pv=amounts(rows,f,prior,pe);yv=amounts(rows,f,last_year,ye)
    comparisons=[]
    for c in sorted(set(cv)|set(pv)|set(yv)):
        val=Decimal(cv.get(c,{}).get('expenditure','0'));old=Decimal(pv.get(c,{}).get('expenditure','0'));year=Decimal(yv.get(c,{}).get('expenditure','0'))
        comparisons.append({'currency':c,'current':str(val),'previous':str(old),'last_year':str(year),'difference':str(val-old),'percentage':str((val-old)/old*100) if old else None,'year_difference':str(val-year),'year_percentage':str((val-year)/year*100) if year else None,'transactions':cv.get(c,{}).get('transactions',0)})
    comparison_groups={key:{'current':grouped(rows,f,key,compare_start,ce),'previous':grouped(rows,f,key,prior,pe),'last_year':grouped(rows,f,key,last_year,ye)} for key in ('bank','account','category')}
    explanations=[]
    for currency in sorted({r['currency'] for r in categories}|set(cv)|set(pv)):
        groups=comparison_groups['category'];labels={r['label'] for r in groups['current']+groups['previous'] if r['currency']==currency}
        for label in labels:
            current=next((Decimal(r['amount']) for r in groups['current'] if r['currency']==currency and r['label']==label),Decimal(0))
            previous=next((Decimal(r['amount']) for r in groups['previous'] if r['currency']==currency and r['label']==label),Decimal(0))
            delta=current-previous
            if delta:
                import hashlib
                identity=hashlib.sha256((currency+':'+label).encode()).hexdigest()[:16]
                explanations.append({'id':identity,'currency':currency,'category':label,'current':str(current),'previous':str(previous),'difference':str(delta),
                    'text':f'{label}: recorded gross debits are {current} {currency}, compared with {previous} {currency}; the change is {delta} {currency}.','source':'Verified category debit aggregates'})
    explanations.sort(key=lambda e:(e['currency'],-abs(Decimal(e['difference']))))
    largest=[r for currency in currencies for r in sorted([r for r in rows if r['currency']==currency and start.isoformat()<=r['date']<=end.isoformat() and included(r,f) and Decimal(r['debit'])>0],key=lambda r:Decimal(r['debit']),reverse=True)[:10]]
    unusual=[]
    by_account=defaultdict(list)
    for row in rows:
        if included(row,f) and Decimal(row['debit'])>0:by_account[(row['account_id'],row['currency'])].append(row)
    for items in by_account.values():
        if len(items)<5:continue
        middle=median([Decimal(r['debit']) for r in items])
        for row in items:
            if start.isoformat()<=row['date']<=end.isoformat() and middle>0 and Decimal(row['debit'])>middle*3:
                unusual.append({**row,'baseline_median':str(middle),'reason':'More than three times the median recorded debit for this account and currency; review the source.'})
    return {'date_from':start,'date_to':end,'today':today,'linked_accounts':len(data['accounts']),'metrics':metrics,'monthly':monthly,'categories':categories,'top_categories':[r for currency in sorted({r['currency'] for r in categories}) for r in sorted([r for r in categories if r['currency']==currency],key=lambda r:Decimal(r['amount']),reverse=True)[:10]],
        'unusual_candidates':unusual[:50],'banks':banks,'accounts':accounts,'daily':daily,'weekly':weekly,'recurring':[r for r in recurring_candidates(rows,f) if start.isoformat()<=r['last_date']<=end.isoformat()],'largest':largest,
        'comparison':{'current_from':compare_start,'current_to':ce,'previous_from':prior,'previous_to':pe,'last_year_from':last_year,'last_year_to':ye,'incomplete_current_month':incomplete,'explanations':explanations,'metrics':comparisons,'groups':comparison_groups},
        'coverage':coverage,'notice':'Confirmed figures use bank-provider records or arithmetically validated approved statements. Credits are not expenditure. Missing statement periods and provider-fetch coverage are not inferred. Potential duplicates stay included until reviewed. Different currencies are never combined.',
        '_rows':rows,'_account_ids':data['account_ids']}
