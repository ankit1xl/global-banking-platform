import uuid
from datetime import UTC,datetime
from decimal import Decimal
from email.message import EmailMessage
from pydantic import BaseModel,ConfigDict,EmailStr,Field,model_validator
from sqlalchemy import select,func
from app.models import ExpenseBudget,ExpenseBudgetAlert,User,Notification,NotificationPreference,AutomationJob
from app.core.errors import Forbidden,NotFound,ValidationFailed
from app.services.expenses import ExpenseFilters,facts,permitted_accounts,scope_ids,today_for
from app.audit.service import record as audit
from app.automation import queue

class BudgetInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    name:str=Field(min_length=2,max_length=120,pattern=r"^[^\r\n]+$")
    currency:str=Field(pattern='^[A-Z]{3}$')
    amount:Decimal=Field(gt=0,max_digits=20,decimal_places=4)
    category_id:uuid.UUID|None=None
    bank_id:uuid.UUID|None=None
    account_id:uuid.UUID|None=None
    account_ids:list[uuid.UUID]|None=Field(None,max_length=2000)
    thresholds:list[int]=Field(default_factory=lambda:[50,75,90,100],min_length=1,max_length=10)
    recipients:list[EmailStr]=Field(default_factory=list,max_length=20)
    email_enabled:bool=False
    include_internal:bool=False
    net_refunds:bool=False
    active:bool=True
    @model_validator(mode='after')
    def valid(self):
        if any(x<1 or x>100 for x in self.thresholds):raise ValueError('Thresholds must be percentages between 1 and 100')
        if self.email_enabled and not self.recipients:raise ValueError('Add email recipients before enabling email alerts')
        return self

def visible(db,p,budget):
    if budget.tenant_id!=p.tenant_id:raise NotFound('Budget not found')
    scope_ids(db,p.tenant_id,budget.account_ids)
    return budget

def write(db,p,body,budget_id=None):
    from app.models import TransactionCategory
    if body.account_ids is not None:scope_ids(db,p.tenant_id,[str(a) for a in body.account_ids])
    accounts=[a for a in permitted_accounts(db,p.tenant_id) if a.currency==body.currency and (body.account_ids is None or a.id in body.account_ids) and (not body.bank_id or a.institution_id==body.bank_id) and (not body.account_id or a.id==body.account_id)]
    if not accounts:raise ValidationFailed('Choose at least one accessible bank account in the budget currency')
    if body.category_id and not db.scalar(select(TransactionCategory.id).where(TransactionCategory.id==body.category_id,TransactionCategory.tenant_id==p.tenant_id)):raise ValidationFailed('Choose a category in your organisation')
    if budget_id:
        budget=db.scalar(select(ExpenseBudget).where(ExpenseBudget.id==budget_id,ExpenseBudget.tenant_id==p.tenant_id).with_for_update())
        if not budget:raise NotFound('Budget not found')
        visible(db,p,budget)
        new_ids=sorted(str(a.id) for a in accounts)
        changed=budget.amount!=body.amount or budget.currency!=body.currency or budget.category_id!=body.category_id or budget.account_ids!=new_ids or budget.thresholds!=sorted(set(body.thresholds)) or budget.include_internal!=body.include_internal or budget.net_refunds!=body.net_refunds
        if changed:budget.revision+=1
    else:
        if db.scalar(select(func.count()).select_from(ExpenseBudget).where(ExpenseBudget.tenant_id==p.tenant_id))>=100:raise ValidationFailed('Up to 100 budgets are supported per organisation')
        budget=ExpenseBudget(tenant_id=p.tenant_id,created_by=p.user_id)
        db.add(budget)
    for key in ('name','currency','amount','category_id','email_enabled','include_internal','net_refunds','active'):setattr(budget,key,getattr(body,key))
    budget.account_ids=sorted(str(a.id) for a in accounts);budget.thresholds=sorted(set(body.thresholds));budget.recipients=list(dict.fromkeys(str(r).casefold() for r in body.recipients))
    db.flush();audit(db,action='expense.budget.save',tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_type='expense_budget',entity_id=budget.id,meta={'scope':budget.account_ids,'revision':budget.revision})
    return budget

def eligible_creator(db,budget):
    user=db.scalar(select(User).where(User.id==budget.created_by,User.tenant_id==budget.tenant_id,User.is_active.is_(True),User.deleted_at.is_(None)))
    if not user:return None
    permissions={p.code for p in user.role.permissions}
    custom=(user.preferences or {}).get('permissions')
    if custom is not None:permissions&=set(custom)
    grants=(user.preferences or {}).get('account_ids')
    if 'transactions:read' not in permissions or (grants is not None and not set(budget.account_ids).issubset(grants)):return None
    return user

def budget_json(db,budget,actual=None):
    today=today_for(db,budget.tenant_id)
    if actual is None:
        creator=eligible_creator(db,budget)
        matching=(creator.preferences or {}).get('account_ids') if creator else budget.account_ids
        data=facts(db,budget.tenant_id,ExpenseFilters(month=today.month,year=today.year,currency=budget.currency,category_id=budget.category_id,include_internal=budget.include_internal,net_refunds=budget.net_refunds),budget.account_ids,matching_account_ids=matching)
        actual=Decimal(next((m['expenditure'] for m in data['metrics'] if m['currency']==budget.currency),'0'))
    alerts=list(db.scalars(select(ExpenseBudgetAlert).where(ExpenseBudgetAlert.tenant_id==budget.tenant_id,ExpenseBudgetAlert.budget_id==budget.id,ExpenseBudgetAlert.month==today.replace(day=1)).order_by(ExpenseBudgetAlert.threshold)))
    jobs={a.job_id:db.get(AutomationJob,a.job_id) for a in alerts if a.job_id}
    return {'id':str(budget.id),'name':budget.name,'currency':budget.currency,'amount':str(budget.amount),'category_id':str(budget.category_id) if budget.category_id else None,
        'account_ids':budget.account_ids,'thresholds':budget.thresholds,'recipients':budget.recipients,'email_enabled':budget.email_enabled,'active':budget.active,'include_internal':budget.include_internal,'net_refunds':budget.net_refunds,
        'revision':budget.revision,'actual':str(actual),'remaining':str(budget.amount-actual),'percentage':str(actual/budget.amount*100),'month':today.strftime('%Y-%m'),
        'alerts':[{'id':str(a.id),'threshold':a.threshold,'amount':str(a.amount),'email_status':jobs[a.job_id].status if a.job_id in jobs and jobs[a.job_id] else 'not_requested'} for a in alerts]}

def evaluate(db,budget):
    budget=db.scalar(select(ExpenseBudget).where(ExpenseBudget.id==budget.id,ExpenseBudget.tenant_id==budget.tenant_id).with_for_update())
    if not budget.active or not eligible_creator(db,budget):return []
    value=budget_json(db,budget);actual=Decimal(value['actual']);today=today_for(db,budget.tenant_id);created=[]
    for threshold in budget.thresholds:
        if actual*100<budget.amount*threshold:continue
        exists=db.scalar(select(ExpenseBudgetAlert.id).where(ExpenseBudgetAlert.budget_id==budget.id,ExpenseBudgetAlert.tenant_id==budget.tenant_id,ExpenseBudgetAlert.month==today.replace(day=1),ExpenseBudgetAlert.threshold==threshold,ExpenseBudgetAlert.revision==budget.revision))
        if exists:continue
        alert=ExpenseBudgetAlert(tenant_id=budget.tenant_id,budget_id=budget.id,month=today.replace(day=1),threshold=threshold,revision=budget.revision,amount=actual,currency=budget.currency)
        db.add(alert);db.flush()
        user=eligible_creator(db,budget)
        disabled=db.scalar(select(NotificationPreference.id).where(NotificationPreference.user_id==user.id,NotificationPreference.type=='expense_budget',NotificationPreference.in_app.is_(False)))
        if not disabled:
            db.add(Notification(tenant_id=budget.tenant_id,user_id=user.id,type='expense_budget',severity='warning',title=f'Budget reached {threshold}%: {budget.name}'[:200],body=f'{actual} {budget.currency} confirmed expenditure against {budget.amount} {budget.currency}.',link='/expenses?tab=budgets',entity_type='expense_budget',entity_id=budget.id,dedupe_key=f'expense-budget:{alert.id}'))
        if budget.email_enabled and budget.recipients:
            job,_=queue.enqueue(db,tenant_id=budget.tenant_id,job_type='expense_budget_email',payload={'alert_id':str(alert.id)},created_by=user.id,trigger='pipeline',idempotency_key=f'expense-budget-email:{alert.id}')
            alert.job_id=job.id
        created.append(str(alert.id))
    db.flush();return created

def tick(db,now):
    from app.services.tenancy import accessible
    for tenant in db.scalars(select(ExpenseBudget.tenant_id).where(ExpenseBudget.active.is_(True)).distinct()):
        if accessible(db,tenant):queue.enqueue(db,tenant_id=tenant,job_type='expense_budget_check',payload={},trigger='schedule',idempotency_key=f'expense-budgets:{tenant}:{now:%Y%m%d%H%M}',priority=150)

def check_job(ctx):
    count=0
    for budget in ctx.db.scalars(select(ExpenseBudget).where(ExpenseBudget.tenant_id==ctx.job.tenant_id,ExpenseBudget.active.is_(True)).order_by(ExpenseBudget.id)):
        count+=len(evaluate(ctx.db,budget))
    return {'alerts_created':count}

def email_job(ctx):
    db,job=ctx.db,ctx.job
    alert=db.scalar(select(ExpenseBudgetAlert).where(ExpenseBudgetAlert.tenant_id==job.tenant_id,ExpenseBudgetAlert.id==uuid.UUID(job.payload['alert_id'])))
    if not alert:return {'skipped':'Alert no longer available'}
    budget=db.get(ExpenseBudget,alert.budget_id)
    if alert.month!=today_for(db,job.tenant_id).replace(day=1):return {'skipped':'The budget month has ended'}
    if not budget or not budget.active or not budget.email_enabled or budget.revision!=alert.revision or not eligible_creator(db,budget):return {'skipped':'Budget or access changed'}
    if Decimal(budget_json(db,budget)['actual'])*100<budget.amount*alert.threshold:return {'skipped':'Expenditure is now below the threshold'}
    from app.services.smtp import submit
    message=EmailMessage();message['Subject']=f'Expense budget alert: {alert.threshold}% - {budget.name}'
    message['To']='undisclosed-recipients:;';message['Message-ID']=f'<expense-budget-{alert.id}@local.banking>'
    message.set_content(f'Budget: {budget.name}\nMonth: {alert.month:%B %Y}\nConfirmed expenditure at crossing: {alert.amount} {alert.currency}\nMonthly budget: {budget.amount} {budget.currency}\nThreshold: {alert.threshold}%\nReview your verified source records in Expense Management. Figures remain in their original currency.')
    submit(db,job.tenant_id,message,budget.recipients,delivery_job=job)
    return {'email_sent':True,'status':'accepted_by_smtp'}
