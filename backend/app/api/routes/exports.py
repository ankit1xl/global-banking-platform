"""Bounded, tenant-scoped table exports. Never export credentials or job payloads."""
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Literal
from fastapi import APIRouter
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from app.api.deps import DB, TenantUser
from app.audit.service import record as audit
from app.core.errors import Forbidden, NotFound, ValidationFailed
from app.models.automation import AutomationJob
from app.models.statements import Statement
from app.models.transactions import Transaction
from app.models.system import AuditLog
from app.models.banking import BankAccount
from app.reports.builders import ReportData, Section
from app.reports.renderers import MIME, to_csv, to_xlsx

router=APIRouter(prefix='/exports',tags=['exports'])

class Filters(BaseModel):
    model_config=ConfigDict(extra='forbid')
    archived: bool=False
    source: str | None=Field(None,max_length=40)
    include_demo: bool=False
    account_id: uuid.UUID | None=None
    statement_id: uuid.UUID | None=None
    status: str | None=Field(None,max_length=150)
    job_type: str | None=Field(None,max_length=80)
    run_id: uuid.UUID | None=None
    date_from: date | None=None
    date_to: date | None=None
    q: str | None=Field(None,max_length=200)
    direction: Literal['credit','debit'] | None=None
    category_id: uuid.UUID | None=None
    min_amount: Decimal | None=None
    max_amount: Decimal | None=None
    currency: str | None=Field(None,pattern='^[A-Za-z]{3}$')
    duplicate_suspect: bool | None=None
    action: str | None=Field(None,max_length=200)
    outcome: str | None=Field(None,max_length=30)
    actor_user_id: uuid.UUID | None=None
    entity_type: str | None=Field(None,max_length=100)
    search: str | None=Field(None,max_length=200)
    bank_id: uuid.UUID | None=None
    verification: str | None=Field(None,max_length=40)
    country: str | None=Field(None,pattern="^[A-Z]{2}$")
    file_format: str | None=Field(None,max_length=10)

class ExportRequest(BaseModel):
    model_config=ConfigDict(extra='forbid')
    format: Literal['csv','xlsx','zip']='csv'
    ids: list[uuid.UUID] | None=Field(None,max_length=10000)
    filters: Filters=Field(default_factory=Filters)


def safe(value):
    if isinstance(value,str) and value.lstrip().startswith(('=','+','-','@','\t','\r')):
        return "'"+value
    return value


def selection_query(resource,model,p,f,ids=None):
    if f.date_from and f.date_to and f.date_from>f.date_to:
        raise ValidationFailed('From date must not be after To date')
    query=select(model).where(model.tenant_id==p.tenant_id)
    if resource in ('statements','balances'):
        query=query.where(Statement.deleted_at.is_not(None) if f.archived and resource=='statements' else model.deleted_at.is_(None))
    if resource=='balances' and not f.include_demo:
        query=query.where(BankAccount.is_demo.is_(False))
    if resource!='statements' and (resource!='transactions' or ids is not None):
        from app.services.list_archive import scope
        query=scope(query,model,resource,p.tenant_id,f.archived)
    if ids is not None:
        if not ids:
            raise ValidationFailed('Select at least one row')
        query=query.where(model.id.in_(set(ids)))
    elif resource=='transactions':
        from app.api.routes.transactions import _filtered
        query=_filtered(p,f.account_id,f.date_from,f.date_to,f.q,f.direction,f.status,f.category_id,
            f.min_amount,f.max_amount,f.currency,f.duplicate_suspect,f.statement_id,archived=f.archived,source=f.source,bank_id=f.bank_id,verification=f.verification,country=f.country)
    else:
        if f.account_id and resource!='audit':
            query=query.where((BankAccount.id if resource=='balances' else model.account_id)==f.account_id)
        if f.status:
            col=Statement.processing_status if resource=='statements' else AutomationJob.status if resource=='jobs' else AuditLog.outcome
            query=query.where(col.in_(f.status.split(',')))
        if resource=='jobs':
            if f.job_type:
                query=query.where(AutomationJob.job_type==f.job_type)
            if f.run_id:
                query=query.where(AutomationJob.run_id==f.run_id)
        if resource=='audit':
            if f.actor_user_id:
                query=query.where(AuditLog.actor_user_id==f.actor_user_id)
            if f.entity_type:
                query=query.where(AuditLog.entity_type==f.entity_type)
            if f.search:
                query=query.where(AuditLog.action.icontains(f.search,autoescape=True)|AuditLog.actor_label.icontains(f.search,autoescape=True)|AuditLog.entity_id.icontains(f.search,autoescape=True))
            if f.action:
                query=query.where(AuditLog.action.ilike(f.action+'%'))
            if f.outcome:
                query=query.where(AuditLog.outcome==f.outcome)
        if resource=='statements' and f.source:
            query=query.where(Statement.source==f.source)
        timestamp=AuditLog.ts if resource=='audit' else model.created_at
        if f.date_from:
            query=query.where(Statement.period_end>=f.date_from) if resource=='statements' else query.where(timestamp>=datetime.combine(f.date_from,datetime.min.time(),UTC))
        if f.date_to:
            query=query.where(Statement.period_start<=f.date_to) if resource=='statements' else query.where(timestamp<datetime.combine(f.date_to+timedelta(days=1),datetime.min.time(),UTC))
    if resource=='statements':
        from app.api.routes.statements import filter_statement_details
        query=filter_statement_details(query,p.tenant_id,bank_id=f.bank_id,country=f.country,currency=f.currency,file_format=f.file_format,q=f.q)
    return query


@router.post('/{resource}')
def table_export(resource: Literal['jobs','statements','transactions','audit','balances'],body: ExportRequest,db: DB,p: TenantUser):
    model,permission={'jobs':(AutomationJob,'automation:read'),'statements':(Statement,'statements:read'),
        'transactions':(Transaction,'transactions:read'),'audit':(AuditLog,'audit:read'),'balances':(BankAccount,'accounts:read')}[resource]
    if not p.has(permission):
        raise Forbidden('You do not have permission to export this table')
    query=selection_query(resource,model,p,body.filters,body.ids)
    ordering=Transaction.booking_date if resource=='transactions' else AuditLog.ts if resource=='audit' else model.created_at
    rows=db.scalars(query.order_by(ordering.desc(),model.id).limit(10001)).all()
    if len(rows)>10000:
        raise ValidationFailed('Export supports up to 10,000 rows. Narrow the filters and export again.')
    if body.ids is not None and len(rows)!=len(set(body.ids)):
        raise NotFound('Some selected records are unavailable. Refresh the table and select again.')
    names={a.id:a.nickname for a in db.scalars(select(BankAccount).where(BankAccount.tenant_id==p.tenant_id))}
    if resource=='transactions':
        columns=['ID','Transaction date','Value date','Account','Description','Reference','Debit','Credit','Currency','Balance','Source','Statement ID','Reconciliation','Duplicate suspect']
        cells=[[str(r.id),str(r.booking_date),str(r.value_date or ''),names.get(r.account_id,''),r.description,r.reference or '',r.debit,r.credit,r.currency,r.running_balance,r.source,str(r.statement_id or ''),r.reconciliation_status,r.duplicate_suspect] for r in rows]
    elif resource=='statements':
        columns=['ID','Account','Filename','Period from','Period to','Status','Transactions','Opening','Closing','Currency','Arithmetic valid','Source','Received']
        cells=[[str(r.id),names.get(r.account_id,''),r.file.original_filename if r.file else '',str(r.period_start or ''),str(r.period_end or ''),r.processing_status,r.transaction_count,r.opening_balance,r.closing_balance,r.currency,r.arithmetic_valid,r.source,str(r.downloaded_at or r.created_at)] for r in rows]
    elif resource=='jobs':
        columns=['ID','Account','Job','Status','Trigger','Attempts','Created','Started','Finished','Error']
        cells=[[str(r.id),names.get(r.account_id,''),r.job_type,r.status,r.trigger,r.attempts,str(r.created_at),str(r.started_at or ''),str(r.finished_at or ''),r.error_message or ''] for r in rows]
    elif resource=='balances':
        from app.balances.service import latest_balances
        snapshots=latest_balances(db,p.tenant_id,[r.id for r in rows]) if rows else []
        accounts={r.id:r for r in rows}
        columns=['Account ID','Account','Bank','Balance type','Amount','Currency','As of','Source','Verification','Minimum target']
        cells=[[str(b.account_id),accounts[b.account_id].nickname,accounts[b.account_id].institution.name,b.balance_type,b.amount,b.currency,str(b.as_of),b.source,b.verification_status,accounts[b.account_id].low_balance_threshold] for b in snapshots]
        if len(cells)>10000:
            raise ValidationFailed('Export supports up to 10,000 balance rows; select fewer accounts')
    else:
        columns=['ID','Time','Action','Actor type','Actor ID','Entity','Entity ID','Outcome','Request ID']
        cells=[[str(r.id),str(r.ts),r.action,r.actor_type,str(r.actor_user_id or ''),r.entity_type or '',str(r.entity_id or ''),r.outcome,r.request_id or ''] for r in rows]
    if body.format=='zip':
        if resource!='statements':
            raise ValidationFailed('ZIP is available for original statement files only')
        if not rows or len(rows)>100:
            raise ValidationFailed('Select between 1 and 100 statements for a files ZIP')
        import io
        import zipfile
        import csv
        from app.statements import storage
        from app.models.system import SystemSetting
        archive=io.BytesIO()
        total_bytes=0
        manifest=[]
        with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as bundle:
            for r in rows:
                if not r.file or not storage.verify_integrity(r.tenant_id,r.file.storage_path,r.file.sha256):
                    raise ValidationFailed('A selected original statement is missing or failed its integrity check')
                original=storage.resolve('statements',r.tenant_id,r.file.storage_path)
                total_bytes+=original.stat().st_size
                if total_bytes>100*1024*1024:
                    raise ValidationFailed('Files ZIP supports up to 100 MB; select fewer statements')
                filename=str(r.id)+'.'+r.file.detected_format
                bundle.write(original,'statements/'+filename)
                evidence=db.scalar(select(SystemSetting).where(SystemSetting.tenant_id==p.tenant_id,
                    SystemSetting.key=='statement_evidence:'+str(r.id)))
                image_name=''
                if evidence:
                    image=storage.resolve('bank_evidence',r.tenant_id,evidence.value['path'])
                    if evidence.value.get('sha256') and storage.sha256_bytes(image.read_bytes())!=evidence.value['sha256']:
                        raise ValidationFailed('A saved bank screen failed its integrity check')
                    total_bytes+=image.stat().st_size
                    if total_bytes>100*1024*1024:
                        raise ValidationFailed('Files ZIP supports up to 100 MB; select fewer statements')
                    image_name='bank-screens/'+str(r.id)+'.png'
                    bundle.write(image,image_name)
                manifest.append([str(r.id),r.file.original_filename,filename,image_name])
            text=io.StringIO()
            writer=csv.writer(text)
            writer.writerow(['Statement ID','Original filename','File in statements folder','Bank screen'])
            writer.writerows([[safe(v) for v in row] for row in manifest])
            bundle.writestr('manifest.csv',text.getvalue().encode('utf-8-sig'))
        audit(db,action='statements.bulk_export',tenant_id=p.tenant_id,actor_user_id=p.user_id,
            meta={'rows':len(rows),'format':'zip','original_files':True})
        db.commit()
        return Response(archive.getvalue(),media_type='application/zip',headers={
            'Content-Disposition':'attachment; filename="statement-files.zip"','Cache-Control':'no-store'})
    report=ReportData(resource.title()+' export',str(len(cells))+' rows',
        [Section(resource.title(),columns,[[safe(v) for v in row] for row in cells])],any(getattr(r,'is_demo',False) for r in rows))
    content=to_csv(report) if body.format=='csv' else to_xlsx(report)
    audit(db,action=resource+'.bulk_export',tenant_id=p.tenant_id,actor_user_id=p.user_id,
        meta={'rows':len(cells),'format':body.format,'selection':'ids' if body.ids is not None else 'filtered'})
    db.commit()
    return Response(content,media_type=MIME[body.format],headers={'Content-Disposition':f'attachment; filename="{resource}.{body.format}"','Cache-Control':'no-store','X-Export-Rows':str(len(cells))})
