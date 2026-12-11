"""Keep the visible bank session alive until captured evidence and downstream work are verified."""
import time
import uuid
from sqlalchemy import select
from app.models.automation import AutomationJob
from app.models.statements import Statement
from app.models.system import SystemSetting
from app.integrations.base.adapter import UserActionRequired
from app.services.monitoring import settings_for
from app.balances.service import fresh_alert_balance, check_low_balance
from app.statements.storage import resolve, sha256_bytes


def screenshot_verified(db,job):
    result=job.result or {}
    if result.get('observation_captured'):
        row=db.scalar(select(SystemSetting).where(SystemSetting.tenant_id==job.tenant_id,
            SystemSetting.key==f'bank_observation:{job.account_id}').execution_options(populate_existing=True))
        if not row or row.value.get('job_id')!=str(job.id):
            return False
        value=row.value
        path,digest=value.get('image_path'),value.get('image_sha256')
        items=[(path,digest)]
    else:
        ids=result.get('statement_ids',[])
        if not ids:
            return False
        items=[]
        for sid in ids:
            row=db.scalar(select(SystemSetting).where(SystemSetting.tenant_id==job.tenant_id,
                SystemSetting.key==f'statement_evidence:{sid}').execution_options(populate_existing=True))
            if not row or row.value.get('job_id')!=str(job.id):
                return False
            items.append((row.value.get('path'),row.value.get('sha256')))
    try:
        return bool(items) and all(path and digest and sha256_bytes(resolve('bank_evidence',job.tenant_id,path).read_bytes())==digest for path,digest in items)
    except Exception:
        return False


def wait_for_completion(ctx,account,timeout,wait=None):
    db,job=ctx.db,ctx.job
    deadline=time.monotonic()+timeout
    last_progress=0.0
    while True:
        db.refresh(account)
        reason='Screenshot has not been verified on disk'
        ready=screenshot_verified(db,job)
        ids=[uuid.UUID(value) for value in (job.result or {}).get('statement_ids',[])]
        checks=[]
        if ready and ids:
            statements=db.scalars(select(Statement).where(Statement.tenant_id==job.tenant_id,
                Statement.account_id==account.id,Statement.id.in_(ids)).execution_options(populate_existing=True)).all()
            ready=len(statements)==len(ids) and all(s.deleted_at is None and s.processing_status in
                ('processed','processed_with_warnings') and s.arithmetic_valid is True for s in statements)
            reason='Statement processing needs attention. Unlock or review the statement in the software; browser stays open.'
            if ready:
                candidates=db.scalars(select(AutomationJob).where(AutomationJob.tenant_id==job.tenant_id,
                    AutomationJob.account_id==account.id,AutomationJob.job_type=='reconcile_account',
                    AutomationJob.payload['statement_id'].astext.in_([str(value) for value in ids]))
                    .order_by(AutomationJob.created_at.desc()).execution_options(populate_existing=True)).all()
                latest={}
                for candidate in candidates:
                    latest.setdefault(candidate.payload.get('statement_id'),candidate)
                checks=list(latest.values())
                ready=all(check.status=='succeeded' for check in checks)
                reason='Waiting for the statement reconciliation job. Review or retry it in the software; browser stays open.'

        monitoring=settings_for(db,account)
        email_status='disabled'
        if ready and monitoring.email_enabled:
            selected=fresh_alert_balance(db,account)
            if selected and (account.low_balance_threshold is None or selected.amount >= account.low_balance_threshold):
                email_status='not_required'
            else:
                token=str((job.payload or {}).get("balance_email_run_key") or job.run_id or job.id)
                key=f"balance-run:{account.id}:{token}"
                email=db.scalar(select(AutomationJob).where(AutomationJob.tenant_id==job.tenant_id,
                    AutomationJob.account_id==account.id,AutomationJob.idempotency_key==key)
                    .execution_options(populate_existing=True).limit(1))
                if email is None and selected:
                    email=check_low_balance(db,account,run_job_id=job.id)
                    db.commit()
                if email is not None:
                    db.refresh(email)
                ready=email is not None and email.status=='succeeded' and (email.result or {}).get('email_sent') is True
                email_status=('already_notified' if not monitoring.repeat_notifications and email.parent_job_id != job.id else 'accepted') if ready else 'pending'
                reason=('Email failed. Review this account SMTP settings and retry its email job; browser stays open.'
                    if email and email.status=='failed' else 'Screenshot saved. Waiting for this run balance email acceptance; browser stays open.')
        if ready:
            ctx.progress(97,'Screenshot, statement checks and enabled email delivery verified; bank browser can close')
            db.commit()
            return {'processing_complete':True,'screenshot_verified':True,'email_status':email_status,
                'parsing':'complete' if ids else 'not_requested','reconciliation':'complete' if checks else 'not_requested'}
        if time.monotonic()-last_progress>=3:
            ctx.progress(85,reason)
            last_progress=time.monotonic()
        db.commit()
        if time.monotonic()>=deadline:
            raise UserActionRequired('Processing is still incomplete: '+reason+' Review the source and retry; no completed result was recorded.',action='processing_pending')
        wait() if wait else time.sleep(1)
