import hashlib
import json
import re
import secrets
import uuid
from datetime import UTC,datetime,timedelta
from decimal import Decimal
from email.message import EmailMessage
from typing import Literal
from xml.sax.saxutils import escape
from pydantic import BaseModel,ConfigDict,EmailStr,Field
from sqlalchemy import select,text
from app.models import Report,ExpenseReportShare,ExpenseShareAccess,User,AutomationJob
from app.core.errors import Forbidden,NotFound,ValidationFailed
from app.audit.service import record as audit
from app.statements import storage
from app.reports.builders import ReportData,Section
from app.reports.renderers import RENDERERS,MIME
from app.reports.expense_html import render_expense_html
from app.services.expenses import ExpenseFilters,facts,included,scope_ids
from app.automation import queue

class Generate(BaseModel):
    model_config=ConfigDict(extra='forbid')
    kind:Literal['monthly','annual','bank','account','category','transactions','budget']='monthly'
    format:Literal['pdf','xlsx','csv','html']='pdf'
    filters:ExpenseFilters=Field(default_factory=ExpenseFilters)

class ShareInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    kind:Literal['link','email']='link'
    recipients:list[EmailStr]=Field(min_length=1,max_length=20)
    message:str=Field('',max_length=2000)
    expires_hours:int=Field(24,ge=1,le=720)
    confirm:bool=False
    request_id:uuid.UUID


def safe(value,fmt):
    if isinstance(value,str):
        if fmt=='pdf':return escape(value)
        if re.fullmatch(r'-?\d+(?:\.\d+)?',value):return value
        if value.lstrip().startswith(('=','+','-','@','\t','\r')):return "'"+value
    return value


def generate(db,p,body):
    from app.services.expense_budgets import budget_json
    from app.models import ExpenseBudget
    f=body.filters
    if body.kind=='annual' and not f.date_from and not f.date_to:f=f.model_copy(update={'month':None,'year':f.year or datetime.now(UTC).year})
    data=facts(db,p.tenant_id,f)
    rows=[r for r in data['_rows'] if data['date_from'].isoformat()<=r['date']<=data['date_to'].isoformat() and included(r,f) and (Decimal(r['debit'])>0 or r['refund_of_id'])]
    if body.format in ('pdf','html') and len(rows)>5000:raise ValidationFailed(body.format.upper()+' detail reports support up to 5,000 records. Narrow filters or choose Excel/CSV for full detail.')
    stamp=datetime.now(UTC)
    sections=[Section('Report scope',['Item','Value'],[['Generated at (UTC)',stamp.isoformat()],['From',str(data['date_from'])],['To',str(data['date_to'])],['Internal transfers included',str(f.include_internal)],['Refunds reduce expenditure',str(f.net_refunds)],['Selected filters',f.model_dump_json(exclude_none=True)],['Coverage',data['notice']]]),
        Section('Expenditure by currency',['Currency','Gross debit expenditure','Linked refunds','Net expenditure','Selected expenditure','Debit transactions'],[[m['currency'],m['gross'],m['refunds'],m['net'],m['expenditure'],m['transactions']] for m in data['metrics']]),
        Section('Statement coverage',['Bank','Account','Covered days','Requested days','Complete statements','Provider records (coverage unknown)'],[[c['bank'],c['account'],c['covered_statement_days'],c['requested_days'],str(c['complete_statement_coverage']),c['provider_records']] for c in data['coverage']])]
    group={'bank':'banks','account':'accounts','category':'categories'}.get(body.kind,'categories')
    sections.append(Section('Spending breakdown',['Name','Currency','Gross debit expenditure','Transactions'],[[r['label'],r['currency'],r['amount'],r['transactions']] for r in data[group]]))
    sections.append(Section('Monthly trend',['Month','Currency','Selected expenditure','Transactions'],[[r['month'],r['currency'],r['amount'],r['transactions']] for r in data['monthly']]))
    if body.kind=='budget':
        budgets=[]
        for b in db.scalars(select(ExpenseBudget).where(ExpenseBudget.tenant_id==p.tenant_id)):
            if set(b.account_ids).issubset(data['_account_ids']):
                value=budget_json(db,b);budgets.append([b.name,value['month'],b.currency,value['amount'],value['actual'],value['remaining']])
        sections.append(Section('Budget versus actual (current month)',['Budget','Month','Currency','Limit','Actual','Remaining'],budgets))
    columns=['Date','Bank','Account','Masked account','Description','Debit','Credit refund','Currency','Category','Reference','Source','Statement ID','Transaction ID']
    details=[[r['date'],r['bank'],r['account'],r['masked_account'],r['description'],r['debit'],r['credit'] if r['refund_of_id'] else '0',r['currency'],r['category'],r['reference'] or '',r['source'],r['statement_id'] or '',r['id']] for r in rows]
    for offset in range(0,max(1,len(details)),1500):sections.append(Section('Expense source details'+(f' {offset//1500+1}' if offset else ''),columns,details[offset:offset+1500]))
    if body.format=='pdf':
        sections=[Section(section.name+(f' {offset//1500+1}' if offset else ''),section.columns,section.rows[offset:offset+1500]) for section in sections for offset in range(0,max(1,len(section.rows)),1500)]
    for section in sections:section.rows=[[safe(value,body.format) for value in row] for row in section.rows]
    report_data=ReportData(title='Expense Management - '+body.kind.title()+' report',subtitle=f"{data['date_from']} to {data['date_to']} | Generated {stamp.isoformat()} | Original currencies, no assumed conversion",sections=sections)
    # Structured companion used by the interactive HTML preview (in-app and on shared links). Same verified facts as the file.
    largest=[r for currency in sorted({r['currency'] for r in rows}) for r in sorted([r for r in rows if r['currency']==currency],key=lambda r:Decimal(r['debit']),reverse=True)[:8]]
    preview={'title':report_data.title,'subtitle':report_data.subtitle,'kind':body.kind,'format':body.format,'generated_at':stamp.isoformat(),'date_from':str(data['date_from']),'date_to':str(data['date_to']),
        'filters':f.model_dump(mode='json',exclude_none=True),'notice':data['notice'],'metrics':data['metrics'],'breakdown':{'group':group,'rows':data[group]},'categories':data['categories'],'banks':data['banks'],'accounts':data['accounts'],
        'monthly':data['monthly'],'coverage':data['coverage'],'budgets':[dict(zip(['name','month','currency','amount','actual','remaining'],b)) for b in budgets] if body.kind=='budget' else [],
        'largest':[{k:r[k] for k in ('id','date','bank','account','description','debit','currency','category')} for r in largest],
        'details':[{k:r[k] for k in ('id','date','bank','account','masked_account','description','debit','credit','currency','category','reference','source')} for r in (rows if body.format=='html' else rows[:200])],
        'transaction_count':len(rows),'account_count':len(data['_account_ids'])}
    content=render_expense_html(preview) if body.format=='html' else RENDERERS[body.format](report_data)
    preview['size_bytes']=len(content)
    if body.format=='html':preview['details']=preview['details'][:200]  # the file holds every row; the in-app preview stays light
    filename=f'expenses-{body.kind}-{stamp:%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:8]}.{body.format}'
    rel=storage.save_generated('reports',p.tenant_id,filename,content)
    preview_bytes=json.dumps(preview,default=str).encode()
    preview_rel=storage.save_generated('reports',p.tenant_id,filename+'.preview.json',preview_bytes)
    rep=Report(tenant_id=p.tenant_id,report_type='expenses',title=report_data.title,file_format=body.format,parameters={
        'filters':f.model_dump(mode='json'),'kind':body.kind,'account_ids':data['_account_ids'],'access_account_ids':sorted(str(a) for a in db.info['account_access']) if db.info.get('account_access') is not None else data['_account_ids'],
        'sha256':hashlib.sha256(content).hexdigest(),'generated_at':stamp.isoformat(),'transaction_count':len(rows),'preview_path':preview_rel,'preview_sha256':hashlib.sha256(preview_bytes).hexdigest()},storage_path=rel,size_bytes=len(content),status='ready',generated_by=p.user_id,trigger='manual',contains_demo_data=False)
    db.add(rep);db.flush()
    audit(db,action='expense.report.generate',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_type='report',entity_id=rep.id,meta={'kind':body.kind,'format':body.format,'account_ids':data['_account_ids']})
    return rep


def get_report(db,p,report_id,shared=False):
    # Explicit report/account scope lets a recipient use an authorised share even with account grants.
    row=db.execute(select(Report.__table__).where(Report.__table__.c.id==report_id,Report.__table__.c.tenant_id==p.tenant_id,Report.__table__.c.report_type=='expenses')).mappings().first()
    if not row:raise NotFound('Expense report not found')
    scope_ids(db,p.tenant_id,row['parameters'].get('account_ids',[]))
    if db.info.get('account_access') is not None and not shared and row['generated_by']!=p.user_id:raise Forbidden('Use the report link explicitly shared with you')
    return row


def report_json(r):
    return {'id':str(r['id']),'title':r['title'],'format':r['file_format'],'status':r['status'],'parameters':r['parameters'],'created_at':r['created_at'],'size_bytes':r['size_bytes']}


def report_path(report):
    path=storage.resolve('reports',report['tenant_id'],report['storage_path'])
    if hashlib.sha256(path.read_bytes()).hexdigest()!=report['parameters'].get('sha256'):raise ValidationFailed('The stored report failed its integrity check; generate it again')
    return path


def preview_json(report):
    rel=report['parameters'].get('preview_path')
    if not rel:raise NotFound('This report was generated before visual previews existed. Generate it again to preview it.')
    path=storage.resolve('reports',report['tenant_id'],rel);raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=report['parameters'].get('preview_sha256'):raise ValidationFailed('The stored report preview failed its integrity check; generate the report again')
    return json.loads(raw)


def html_document(report):
    """Web view of a report. HTML reports serve their stored file; other formats render the same preview facts."""
    if report['file_format']=='html':return report_path(report).read_bytes()
    return render_expense_html(preview_json(report))


def share(db,p,report_id,body):
    report=get_report(db,p,report_id)
    if not body.confirm:raise ValidationFailed('Explicitly confirm the report recipients and sharing action')
    db.execute(text('SELECT pg_advisory_xact_lock(:key)'),{'key':body.request_id.int & ((1<<63)-1)})
    existing=db.scalar(select(ExpenseReportShare).where(ExpenseReportShare.tenant_id==p.tenant_id,ExpenseReportShare.request_id==body.request_id))
    if existing and (existing.report_id!=report_id or existing.created_by!=p.user_id):raise ValidationFailed('This sharing request ID has already been used')
    if existing:return {'id':str(existing.id),'status':existing.status,'message':'This sharing request was already recorded. Create a new link to obtain a new token.'}
    recipients=list(dict.fromkeys(str(email).casefold() for email in body.recipients))
    # Links may go to anyone (inside or outside the organisation). The recipient list is recorded for the sharing history;
    # access is controlled by the unguessable token, its expiry and revocation.
    raw=secrets.token_urlsafe(32) if body.kind=='link' else None
    record=ExpenseReportShare(tenant_id=p.tenant_id,report_id=report_id,kind=body.kind,token_hash=hashlib.sha256(raw.encode()).hexdigest() if raw else None,
        recipients=recipients,message=body.message,expires_at=datetime.now(UTC)+timedelta(hours=body.expires_hours),created_by=p.user_id,request_id=body.request_id,status='ready' if raw else 'queued')
    db.add(record);db.flush()
    if body.kind=='email':
        job,_=queue.enqueue(db,tenant_id=p.tenant_id,job_type='expense_report_email',payload={'share_id':str(record.id)},created_by=p.user_id,trigger='manual',idempotency_key=f'expense-report-share:{record.id}')
        record.job_id=job.id
    audit(db,action='expense.report.share',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_type='report',entity_id=report_id,meta={'share_id':str(record.id),'kind':body.kind,'recipient_count':len(recipients),'expires_at':record.expires_at.isoformat()})
    from app.core.config import get_settings
    s=get_settings()  # Absolute links on the configured public origin, so recipients on other devices can open them.
    return {'id':str(record.id),'status':record.status,'link':f'{s.public_app_url}/expenses/shared#{raw}' if raw else None,'view_link':f'{s.public_app_url}{s.api_prefix}/expenses/shared/view/{raw}' if raw else None,'public_origin':s.public_app_url,'expires_at':record.expires_at,'message':'Anyone with this link can open the report until it expires or is revoked. The link is shown once.' if raw else 'Email queued; acceptance will be recorded after SMTP submission.'}


def shared_report(db,token,*,ip=None,user_agent=None,user_id=None,event='open'):
    """Resolve a public share token. No login is required: the unguessable token, expiry and revocation control access."""
    from app.services.tenancy import accessible
    if not 30<=len(token)<=100:raise NotFound('Report share not found')
    record=db.scalar(select(ExpenseReportShare).where(ExpenseReportShare.token_hash==hashlib.sha256(token.encode()).hexdigest()))
    if not record:raise NotFound('Report share not found')
    outcome='allowed'
    if record.revoked_at:outcome='revoked'
    elif not record.expires_at or record.expires_at<=datetime.now(UTC):outcome='expired'
    elif not accessible(db,record.tenant_id):outcome='denied'
    elif not sharer_still_authorised(db,record):outcome='denied'
    report=None
    if outcome=='allowed':
        report=db.execute(select(Report.__table__).where(Report.__table__.c.id==record.report_id,Report.__table__.c.tenant_id==record.tenant_id,Report.__table__.c.report_type=='expenses')).mappings().first()
        if not report:outcome='denied'
    db.add(ExpenseShareAccess(tenant_id=record.tenant_id,share_id=record.id,user_id=user_id,outcome=outcome,ip=ip,event=event))
    audit(db,action='expense.share.access',tenant_id=record.tenant_id,actor_user_id=user_id,actor_type='user' if user_id else 'link',actor_label=None if user_id else 'Shared link',entity_type='expense_share',entity_id=record.id,
        outcome='success' if outcome=='allowed' else 'denied',meta={'result':outcome,'event':event},ip=ip,user_agent=user_agent)
    db.commit()
    if outcome!='allowed':raise Forbidden('This report link has expired or been revoked. Ask the sender for a new link.')
    return report,record


def sharer_still_authorised(db,record):
    """A link only stays valid while the person who shared it could still open the report themselves."""
    user=db.scalar(select(User).where(User.id==record.created_by,User.tenant_id==record.tenant_id,User.is_active.is_(True),User.deleted_at.is_(None)))
    if not user:return False
    perms={p.code for p in user.role.permissions}
    if (user.preferences or {}).get('permissions') is not None:perms&=set(user.preferences['permissions'])
    if not {'transactions:read','reports:read'}.issubset(perms):return False
    grants=(user.preferences or {}).get('account_ids')
    if grants is not None:
        report=db.execute(select(Report.__table__.c.parameters).where(Report.__table__.c.id==record.report_id,Report.__table__.c.tenant_id==record.tenant_id)).scalar()
        if not set((report or {}).get('account_ids',[])).issubset(grants):return False
    return True


def email_job(ctx):
    from app.api.deps import Principal
    from app.services.smtp import submit
    db,job=ctx.db,ctx.job
    record=db.scalar(select(ExpenseReportShare).where(ExpenseReportShare.tenant_id==job.tenant_id,ExpenseReportShare.id==uuid.UUID(job.payload['share_id'])))
    if not record or record.revoked_at or record.expires_at<=datetime.now(UTC):return {'skipped':'Share expired or revoked'}
    user=db.scalar(select(User).where(User.id==record.created_by,User.tenant_id==job.tenant_id,User.is_active.is_(True),User.deleted_at.is_(None)))
    if not user:return {'skipped':'Sender no longer active'}
    perms={p.code for p in user.role.permissions}
    if (user.preferences or {}).get('permissions') is not None:perms&=set(user.preferences['permissions'])
    if not {'transactions:read','reports:write'}.issubset(perms):return {'skipped':'Sender permissions changed'}
    p=Principal(user=user,tenant_id=job.tenant_id,session_id=uuid.uuid4(),role=user.role.code,permissions=perms)
    report=get_report(db,p,record.report_id)
    grants=(user.preferences or {}).get('account_ids')
    if grants is not None and not set(report['parameters'].get('account_ids',[])).issubset(grants):return {'skipped':'Sender account access changed'}
    path=report_path(report)
    if path.stat().st_size>15*1024*1024:raise ValidationFailed('Report is too large for an email attachment; use a secure link or narrower report')
    message=EmailMessage();message['Subject']='Expense report: '+report['title'];message['To']='undisclosed-recipients:;';message['Message-ID']=f'<expense-share-{record.id}@local.banking>'
    message.set_content((record.message+'\n\n' if record.message else '')+'Expense report explicitly shared by your organisation. Generated at '+report['parameters']['generated_at']+'. Figures use the reporting scope shown in the attachment.')
    main,sub=MIME[report['file_format']].split('/',1)
    message.add_attachment(path.read_bytes(),maintype=main,subtype=sub,filename=path.name)
    submit(db,job.tenant_id,message,record.recipients,delivery_job=job)
    record.status='accepted_by_smtp';db.commit()
    return {'email_sent':True,'status':'accepted_by_smtp','share_id':str(record.id)}
