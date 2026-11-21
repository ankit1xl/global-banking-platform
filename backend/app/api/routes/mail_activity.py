"""Account SMTP readiness and real balance-email delivery history, without secrets."""
import uuid
from fastapi import APIRouter, Query
from sqlalchemy import case, func, select
from app.api.deps import DB, Principal, require
from app.api import serializers as S
from app.models.automation import AutomationJob
from app.models.banking import BankAccount
from app.services.account_mail import ready, row_for
from app.services.monitoring import settings_for

router=APIRouter(prefix='/mail-activity',tags=['mail activity'])
MAIL_TYPES=('balance_email','low_balance_email')

@router.get('')
def mail_activity(db: DB,p: Principal=require('audit:read'),account_id: uuid.UUID | None=None,
        status: str | None=Query(None,pattern='^(accepted|failed|pending|skipped|cancelled)$'),
        page: int=Query(1,ge=1),page_size: int=Query(20,ge=1,le=100)):
    state=case((AutomationJob.status=='cancelled','cancelled'),
        (AutomationJob.status=='failed','failed'),
        ((AutomationJob.status=='succeeded') & (AutomationJob.result['email_sent'].astext=='true'),'accepted'),
        (AutomationJob.status=='succeeded','skipped'),else_='pending')
    base=select(AutomationJob).where(AutomationJob.tenant_id==p.tenant_id,AutomationJob.job_type.in_(MAIL_TYPES))
    if account_id:
        base=base.where(AutomationJob.account_id==account_id)
    counts=dict(db.execute(select(state,func.count()).where(AutomationJob.tenant_id==p.tenant_id,
        AutomationJob.job_type.in_(MAIL_TYPES),AutomationJob.account_id==account_id if account_id else True).group_by(state)).all())
    if status:
        base=base.where(state==status)
    total=db.scalar(select(func.count()).select_from(base.subquery())) or 0
    jobs=db.scalars(base.order_by(AutomationJob.created_at.desc(),AutomationJob.id).offset((page-1)*page_size).limit(page_size)).all()
    accounts=db.scalars(select(BankAccount).where(BankAccount.tenant_id==p.tenant_id)).all()
    names={a.id:a.nickname for a in accounts}
    configurations=[]
    for a in accounts:
        if a.deleted_at or a.is_demo:
            continue
        monitoring=settings_for(db,a)
        configured=ready(db,a)
        configurations.append({'account_id':str(a.id),'account_name':a.nickname,'account_number_masked':a.account_number_masked,
            'configured':configured,'source':'account' if row_for(db,a) else 'environment' if configured else 'missing',
            'email_enabled':monitoring.email_enabled,'recipient_count':len(monitoring.recipients),
            'target':S.money(a.low_balance_threshold),'currency':a.currency})
    def item(j):
        result=j.result or {}
        delivery='cancelled' if j.status=='cancelled' else 'failed' if j.status=='failed' else \
            'accepted' if j.status=='succeeded' and result.get('email_sent') is True else \
            'skipped' if j.status=='succeeded' else 'pending'
        return {'id':str(j.id),'account_id':str(j.account_id) if j.account_id else None,
            'account_name':names.get(j.account_id,'Archived account'),'status':delivery,'job_status':j.status,
            'attempts':j.attempts,'max_attempts':j.max_attempts,'created_at':j.created_at,'finished_at':j.finished_at,
            'balance_as_of':result.get('balance_as_of'),'balance_status':result.get('balance_status'),
            'recipient_count':result.get('recipient_count'),'error':j.error_message,'skipped':result.get('skipped')}
    return {**S.page([item(j) for j in jobs],total,page,page_size),'counts':{k:counts.get(k,0) for k in
        ('accepted','failed','pending','skipped','cancelled')},'accounts':configurations,
        'basis':'All recorded balance-email jobs. Accepted means SMTP accepted the message, not confirmed inbox delivery.'}
