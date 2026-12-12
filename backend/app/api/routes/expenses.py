import uuid
from datetime import UTC,datetime
from decimal import Decimal
from typing import Annotated
from fastapi import APIRouter,Query,Request
from fastapi.responses import FileResponse,Response
from pydantic import BaseModel,ConfigDict,Field
from sqlalchemy import select,func
from app.api.deps import DB,Principal,client_ip,get_principal,require
from app.core.errors import AppError,Forbidden,NotFound,ValidationFailed
from app.models import TransactionCategory,ExpenseBudget,ExpenseBudgetAlert,ExpenseReportShare,ExpenseShareAccess,Report,AutomationJob
from app.services.expenses import ExpenseFilters,facts,permitted_accounts,scope_ids
from app.services import expense_review as reviews,expense_budgets as budgets,expense_reports as reports
from app.audit.service import record as audit
from app.reports.renderers import MIME


def require_organisation_scope(p):
    """Categories are shared by every user of the organisation; account-restricted users cannot rewrite them."""
    if (p.user.preferences or {}).get('account_ids') is not None:
        from app.core.errors import Forbidden
        raise Forbidden('Changing shared expense categories requires organisation-wide account access')


router=APIRouter(prefix='/expenses',tags=['expense-management'])
Filters=Annotated[ExpenseFilters,Query()]

@router.get('/facts')
def overview(db:DB,f:Filters,p:Principal=require('transactions:read')):
    data=facts(db,p.tenant_id,f)
    return {key:value for key,value in data.items() if not key.startswith('_')}

class ComparisonInsights(BaseModel):
    model_config=ConfigDict(extra='forbid')
    filters:ExpenseFilters=Field(default_factory=ExpenseFilters)
    consent:bool=False
    provider:str=Field(max_length=40)
    model:str=Field(max_length=120)

@router.post('/comparison-insights')
def comparison_insights(body:ComparisonInsights,db:DB,p:Principal=require('transactions:read')):
    from app.services.intelligence import config,external_analysis
    cfg=config(db,p.tenant_id)
    if not body.consent or not cfg.get('external_processing_enabled') or not cfg.get('api_key') or cfg.get('provider')!=body.provider or cfg.get('model')!=body.model:raise ValidationFailed('Authorise the displayed provider/model before sending filtered aggregate facts')
    data=facts(db,p.tenant_id,body.filters)
    candidates=data['comparison']['explanations'][:100]
    selected=external_analysis(cfg,[],facts=candidates)['selected_ids'] if candidates else []
    lookup={e['id']:e for e in candidates}
    if any(key not in lookup for key in selected):raise ValidationFailed('AI returned unsupported comparison facts')
    audit(db,action='expense.comparison.ai',tenant_id=p.tenant_id,actor_user_id=p.user_id,meta={'provider':body.provider,'model':body.model,'consent':True,'fact_ids':selected})
    return {'insights':[lookup[key] for key in selected],'method':'AI prioritises recorded comparisons; all displayed amounts and statements come from verified stored facts.'}

@router.get('/transactions')
def transactions(db:DB,f:Filters,p:Principal=require('transactions:read')):
    data=facts(db,p.tenant_id,f)
    rows=[r for r in data['_rows'] if data['date_from'].isoformat()<=r['date']<=data['date_to'].isoformat() and (Decimal(r['debit'])>0 or r['refund_of_id'] or f.include_credits)]
    rows.sort(key=lambda r:(r['date'],r['id']),reverse=True)
    return {'items':rows[(f.page-1)*f.page_size:f.page*f.page_size],'page':f.page,'pages':(len(rows)+f.page_size-1)//f.page_size,'total':len(rows),'date_from':data['date_from'],'date_to':data['date_to'],'notice':'Verified, pending, transfer and duplicate review states remain visible. Only eligible confirmed records enter totals.'}

@router.get('/ai-configuration')
def ai_config(db:DB,p:Principal=require('transactions:read')):
    from app.services.intelligence import public_config
    return public_config(db,p.tenant_id)

@router.get('/source-transactions')
def source_transactions(db:DB,p:Principal=require('transactions:read'),q:str=Query('',max_length=100),currency:str|None=None):
    from app.models import Transaction
    query=select(Transaction).where(Transaction.tenant_id==p.tenant_id,Transaction.is_demo.is_(False),Transaction.debit>0)
    if currency:query=query.where(Transaction.currency==currency)
    if q:query=query.where(Transaction.description.icontains(q,autoescape=True)|Transaction.reference.icontains(q,autoescape=True))
    rows=db.scalars(query.order_by(Transaction.booking_date.desc()).limit(50))
    return [{'id':str(t.id),'description':t.description,'date':t.booking_date,'debit':str(t.debit),'currency':t.currency,'account_id':str(t.account_id)} for t in rows]

class CategoryInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    name:str=Field(min_length=2,max_length=80)
    colour:str=Field('#2563EB',pattern='^#[0-9A-Fa-f]{6}$')
    keywords:list[str]=Field(default_factory=list,max_length=30)

@router.get('/categories')
def categories(db:DB,p:Principal=require('transactions:read')):
    from app.services.expenses import category_rows
    return [{'id':str(c.id),'name':c.name,'colour':c.colour,'keywords':c.keywords,'direction':c.direction} for c in category_rows(db,p.tenant_id)]

@router.post('/categories',status_code=201)
def create_category(body:CategoryInput,db:DB,p:Principal=require('transactions:write')):
    require_organisation_scope(p)
    if any(not k.strip() or len(k)>80 for k in body.keywords):raise ValidationFailed('Use keywords between 1 and 80 characters')
    if db.scalar(select(TransactionCategory.id).where(TransactionCategory.tenant_id==p.tenant_id,func.lower(TransactionCategory.name)==body.name.strip().lower())):raise ValidationFailed('A category with that name already exists')
    row=TransactionCategory(tenant_id=p.tenant_id,name=body.name.strip(),colour=body.colour,keywords=body.keywords,direction='debit',priority=100)
    db.add(row);db.flush();audit(db,action='expense.category.create',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=row.id)
    return {'id':str(row.id),'name':row.name}

@router.put('/categories/{category_id}')
def edit_category(category_id:uuid.UUID,body:CategoryInput,db:DB,p:Principal=require('transactions:write')):
    require_organisation_scope(p)
    row=db.scalar(select(TransactionCategory).where(TransactionCategory.tenant_id==p.tenant_id,TransactionCategory.id==category_id))
    if not row:raise NotFound('Category not found')
    if any(not k.strip() or len(k)>80 for k in body.keywords):raise ValidationFailed('Use keywords between 1 and 80 characters')
    if db.scalar(select(TransactionCategory.id).where(TransactionCategory.tenant_id==p.tenant_id,TransactionCategory.id!=category_id,func.lower(TransactionCategory.name)==body.name.strip().lower())):raise ValidationFailed('A category with that name already exists')
    row.name=body.name.strip();row.colour=body.colour;row.keywords=body.keywords
    audit(db,action='expense.category.update',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=row.id)
    return {'id':str(row.id),'name':row.name}

@router.put('/transactions/{transaction_id}/review')
def review(transaction_id:uuid.UUID,body:reviews.Review,db:DB,p:Principal=require('transactions:write','transactions:read')):
    return reviews.review(db,p,transaction_id,body)

@router.post('/suggestions')
def suggestions(body:reviews.SuggestRequest,db:DB,p:Principal=require('transactions:write','transactions:read')):
    return reviews.suggest(db,p,body)

@router.get('/budgets')
def list_budgets(db:DB,p:Principal=require('transactions:read')):
    allowed=sorted(str(a.id) for a in permitted_accounts(db,p.tenant_id))
    rows=db.scalars(select(ExpenseBudget).where(ExpenseBudget.tenant_id==p.tenant_id,ExpenseBudget.account_ids.contained_by(allowed)).order_by(ExpenseBudget.created_at.desc()))
    return [budgets.budget_json(db,b) for b in rows]

@router.post('/budgets',status_code=201)
def create_budget(body:budgets.BudgetInput,db:DB,p:Principal=require('transactions:write','transactions:read')):
    b=budgets.write(db,p,body);budgets.evaluate(db,b);return budgets.budget_json(db,b)

@router.put('/budgets/{budget_id}')
def edit_budget(budget_id:uuid.UUID,body:budgets.BudgetInput,db:DB,p:Principal=require('transactions:write','transactions:read')):
    b=budgets.write(db,p,body,budget_id);budgets.evaluate(db,b);return budgets.budget_json(db,b)

@router.post('/budgets/check')
def check_budgets(db:DB,p:Principal=require('transactions:write','transactions:read')):
    count=0
    for b in db.scalars(select(ExpenseBudget).where(ExpenseBudget.tenant_id==p.tenant_id).order_by(ExpenseBudget.id)):
        try:budgets.visible(db,p,b)
        except Forbidden:continue
        count+=len(budgets.evaluate(db,b))
    return {'alerts_created':count}

@router.delete('/budgets/{budget_id}')
def pause_budget(budget_id:uuid.UUID,db:DB,p:Principal=require('transactions:write')):
    b=db.scalar(select(ExpenseBudget).where(ExpenseBudget.id==budget_id,ExpenseBudget.tenant_id==p.tenant_id).with_for_update())
    if not b:raise NotFound('Budget not found')
    budgets.visible(db,p,b);b.active=False
    audit(db,action='expense.budget.pause',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=b.id)
    return {'paused':True}

@router.post('/reports',status_code=201)
def generate_report(body:reports.Generate,db:DB,p:Principal=require('reports:write','transactions:read')):
    r=reports.generate(db,p,body);return reports.report_json({c.name:getattr(r,c.name) for c in Report.__table__.columns})

@router.get('/reports')
def list_reports(db:DB,p:Principal=require('reports:read','transactions:read'),page:int=Query(1,ge=1),page_size:int=Query(20,ge=1,le=100)):
    t=Report.__table__;q=select(t).where(t.c.tenant_id==p.tenant_id,t.c.report_type=='expenses')
    if db.info.get('account_access') is not None:q=q.where(t.c.generated_by==p.user_id,t.c.parameters['account_ids'].contained_by(sorted(str(a) for a in db.info['account_access'])))
    total=db.scalar(select(func.count()).select_from(q.subquery()))
    rows=db.execute(q.order_by(t.c.created_at.desc()).offset((page-1)*page_size).limit(page_size)).mappings()
    return {'items':[reports.report_json(r) for r in rows],'total':total,'page':page,'pages':(total+page_size-1)//page_size}

@router.get('/reports/{report_id}/download')
def download_report(report_id:uuid.UUID,db:DB,p:Principal=require('reports:read','transactions:read')):
    r=reports.get_report(db,p,report_id);path=reports.report_path(r)
    audit(db,action='expense.report.download',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=r['id']);db.commit()
    return FileResponse(path,media_type=MIME[r['file_format']],filename=path.name,headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'})

@router.get('/reports/{report_id}/preview')
def preview_report(report_id:uuid.UUID,db:DB,p:Principal=require('reports:read','transactions:read')):
    r=reports.get_report(db,p,report_id)
    return {'report':reports.report_json(r),'preview':reports.preview_json(r)}

HTML_VIEW_HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'"}

@router.get('/reports/{report_id}/html')
def html_report(report_id:uuid.UUID,db:DB,p:Principal=require('reports:read','transactions:read')):
    """Signed-in web view of any report as the animated HTML document."""
    r=reports.get_report(db,p,report_id)
    audit(db,action='expense.report.view',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=r['id']);db.commit()
    return Response(content=reports.html_document(r),media_type='text/html; charset=utf-8',headers=HTML_VIEW_HEADERS)

@router.post('/reports/{report_id}/shares',status_code=201)
def share(report_id:uuid.UUID,body:reports.ShareInput,db:DB,p:Principal=require('reports:write','reports:read','transactions:read')):
    return reports.share(db,p,report_id,body)

@router.get('/reports/{report_id}/shares')
def share_history(report_id:uuid.UUID,db:DB,p:Principal=require('reports:read','transactions:read')):
    reports.get_report(db,p,report_id)
    rows=db.scalars(select(ExpenseReportShare).where(ExpenseReportShare.tenant_id==p.tenant_id,ExpenseReportShare.report_id==report_id).order_by(ExpenseReportShare.created_at.desc()))
    result=[]
    for r in rows:
        job=db.get(AutomationJob,r.job_id) if r.job_id else None
        accesses=list(db.scalars(select(ExpenseShareAccess).where(ExpenseShareAccess.tenant_id==p.tenant_id,ExpenseShareAccess.share_id==r.id).order_by(ExpenseShareAccess.created_at.desc()).limit(100)))
        result.append({'id':str(r.id),'kind':r.kind,'recipients':r.recipients,'message':r.message,'created_at':r.created_at,'expires_at':r.expires_at,'revoked_at':r.revoked_at,'status':job.status if job and r.status!='accepted_by_smtp' else r.status,'job_id':str(r.job_id) if r.job_id else None,
            'access_history':[{'at':a.created_at,'user_id':str(a.user_id) if a.user_id else None,'outcome':a.outcome,'event':a.event,'ip':a.ip} for a in accesses]})
    return result

@router.delete('/shares/{share_id}')
def revoke(share_id:uuid.UUID,db:DB,p:Principal=require('reports:write','transactions:read')):
    r=db.scalar(select(ExpenseReportShare).where(ExpenseReportShare.id==share_id,ExpenseReportShare.tenant_id==p.tenant_id).with_for_update())
    if not r:raise NotFound('Report share not found')
    reports.get_report(db,p,r.report_id)
    if r.created_by!=p.user_id and p.role not in ('owner','admin'):raise Forbidden('Only the share creator or an organisation administrator can revoke this share')
    r.revoked_at=datetime.now(UTC)
    audit(db,action='expense.share.revoke',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=r.id)
    return {'revoked':True,'notice':'Revocation stops link downloads and queued emails. Email attachments already delivered cannot be recalled.'}

class SharedToken(BaseModel):
    model_config=ConfigDict(extra='forbid')
    token:str=Field(min_length=30,max_length=100)

def _optional_user_id(request:Request,db):
    """Shared links are public; if the visitor happens to be signed in, record who opened it."""
    if not request.headers.get('authorization','').lower().startswith('bearer '):return None
    try:return get_principal(request,db).user_id
    except AppError:return None

@router.post('/shared/preview')
def preview_shared(body:SharedToken,request:Request,db:DB):
    """Public: interactive preview for a shared link. Access is controlled by the token, expiry and revocation."""
    r,share=reports.shared_report(db,body.token,ip=client_ip(request),user_agent=request.headers.get('user-agent'),user_id=_optional_user_id(request,db),event='preview')
    return {'share':{'expires_at':share.expires_at,'message':share.message,'created_at':share.created_at},'report':reports.report_json(r),'preview':reports.preview_json(r)}

@router.get('/shared/view/{token}')
def view_shared(token:str,request:Request,db:DB):
    """Public: opens the shared report directly as a web page (the dashboard-style link). No login; token, expiry and revocation control access."""
    r,_=reports.shared_report(db,token,ip=client_ip(request),user_agent=request.headers.get('user-agent'),user_id=_optional_user_id(request,db),event='view')
    return Response(content=reports.html_document(r),media_type='text/html; charset=utf-8',headers=HTML_VIEW_HEADERS)

@router.post('/shared/open')
def open_shared(body:SharedToken,request:Request,db:DB):
    """Public: download the original file behind a shared link."""
    r,_=reports.shared_report(db,body.token,ip=client_ip(request),user_agent=request.headers.get('user-agent'),user_id=_optional_user_id(request,db),event='download');path=reports.report_path(r)
    return FileResponse(path,media_type=MIME[r['file_format']],filename=path.name,headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'})
