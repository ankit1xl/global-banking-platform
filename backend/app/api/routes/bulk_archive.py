"""Review exact selections before reversible removal from module lists."""
import uuid
from datetime import UTC, datetime
from typing import Literal
from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete
from app.api.deps import DB, CurrentUser
from app.api.routes.exports import Filters, selection_query
from app.audit.service import record as audit
from app.core.errors import Conflict, Forbidden, NotFound, ValidationFailed
from app.models.automation import AutomationJob
from app.models.banking import BankAccount
from app.models.statements import Statement
from app.models.system import AuditLog, SystemSetting
from app.models.transactions import Transaction
from app.services.list_archive import key, mark_many

router=APIRouter(prefix='/records',tags=['bulk archive'])
Resource=Literal['jobs','statements','transactions','audit','balances']
MODELS={'jobs':AutomationJob,'statements':Statement,'transactions':Transaction,'audit':AuditLog,'balances':BankAccount}
PERMISSIONS={'jobs':'automation:manage','statements':'statements:write','transactions':'transactions:write',
    'audit':'settings:manage','balances':'accounts:write'}
DESCRIPTIONS={
    'jobs':'Finished jobs move to the archive. Queued or waiting jobs are cancelled first. Running jobs stay visible until they finish.',
    'statements':'Statements move to the archive. Original files, transactions and previous reconciliation history are retained. Archived statements are excluded from new statement checks.',
    'transactions':'Removes rows from the Transactions list only. Original bank values, balances, analytics and reconciliation evidence stay intact.',
    'audit':'Removes events from the default list only. The immutable audit records remain preserved and can be restored to the list.',
    'balances':'Hides selected accounts from this balance list only. Bank accounts, snapshots, targets and scheduled checks stay intact.'}

class Selection(BaseModel):
    model_config=ConfigDict(extra='forbid')
    ids: list[uuid.UUID] | None=Field(None,max_length=10000)
    filters: Filters=Field(default_factory=Filters)
    action: Literal['archive','restore']='archive'


def records(db,p,resource,body,lock=False):
    if not p.has(PERMISSIONS[resource]):
        raise Forbidden('You do not have permission to remove or restore these records')
    f=body.filters.model_copy(update={'archived':body.action=='restore'})
    query=selection_query(resource,MODELS[resource],p,f,body.ids).order_by(MODELS[resource].id).limit(10001)
    if lock:
        query=query.with_for_update(of=MODELS[resource])
    rows=db.scalars(query).all()
    if len(rows)>10000:
        raise ValidationFailed('Select at most 10,000 records or narrow the filters')
    if body.ids is not None and len(rows)!=len(set(body.ids)):
        raise NotFound('Some selected records changed or are unavailable. Refresh and select again.')
    return rows


@router.post('/{resource}/archive-preview')
def preview(resource: Resource,body: Selection,db: DB,p: CurrentUser):
    rows=records(db,p,resource,body)
    blocked=[r for r in rows if resource=='jobs' and body.action=='archive' and r.status=='running']
    allowed=[r for r in rows if r not in blocked]
    return {'ids':[str(r.id) for r in allowed],'count':len(allowed),'blocked':len(blocked),
        'action':body.action,'description':DESCRIPTIONS[resource] if body.action=='archive' else 'Returns the selected archived records to the normal list. Cancelled jobs remain cancelled; restoring does not run a bank check or send email.'}


@router.post('/{resource}/archive')
def archive(resource: Resource,body: Selection,db: DB,p: CurrentUser):
    if not body.ids:
        raise ValidationFailed('Preview the selection and confirm explicit record IDs first')
    rows=records(db,p,resource,body,lock=True)
    if resource=='jobs' and body.action=='archive' and any(r.status=='running' for r in rows):
        raise Conflict('A selected job started running. Refresh the preview; no records were removed.')
    cancelled=0
    stamp=datetime.now(UTC)
    for row in rows:
        if resource=='statements':
            row.deleted_at=stamp if body.action=='archive' else None
        elif body.action=='archive':
            if resource=='jobs' and row.status in ('queued','retry_scheduled','awaiting_user'):
                from app.automation.service import cancel_job
                cancel_job(db,p.tenant_id,p.user_id,row.id)
                cancelled+=1
    if resource!='statements':
        if body.action=='archive':
            mark_many(db,p.tenant_id,resource,[r.id for r in rows],p.user_id)
        else:
            keys=[key(resource,r.id) for r in rows]
            for offset in range(0,len(keys),1000):
                db.execute(delete(SystemSetting).where(SystemSetting.tenant_id==p.tenant_id,
                    SystemSetting.key.in_(keys[offset:offset+1000])))
    audit(db,action=f'{resource}.bulk_{body.action}',tenant_id=p.tenant_id,actor_user_id=p.user_id,
        meta={'count':len(rows),'ids':[str(r.id) for r in rows],'cancelled_jobs':cancelled,'permanent_delete':False})
    db.commit()
    return {'count':len(rows),'cancelled_jobs':cancelled,'action':body.action}
