"""Attach only hash-verified bank evidence belonging to this account and collection run."""
from sqlalchemy import select
from app.models.system import SystemSetting
from app.statements.storage import resolve, sha256_bytes


def attach_bank_logo(db, account, message):
    import base64
    institution_id = getattr(account, 'institution_id', None)
    if institution_id is None:
        return False
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id,
        SystemSetting.key == f"bank_logo:{institution_id}"))
    if row is None:
        from app.integrations.banks.branding import logo_code, logo_path
        path = logo_path(logo_code(account.institution))
        if path is None:
            return False
        content = path.read_bytes()
    else:
        try:
            content = base64.b64decode(row.value['png'], validate=True)
        except (ValueError, KeyError, TypeError):
            return False
    try:
        content = bytes(content)
    except (ValueError, KeyError, TypeError):
        return False
    if len(content) > 1024*1024 or not content.startswith(b'\x89PNG\r\n\x1a\n'):
        return False
    html = message.get_body(preferencelist=('html',))
    if html is None:
        return False
    html.set_content(html.get_content().replace('<!--bank-logo-->', '<img src="cid:bank-brand-logo" alt="Bank logo" style="max-width:180px;max-height:70px;margin-bottom:16px">'), subtype='html')
    html.add_related(content, maintype='image', subtype='png', cid='<bank-brand-logo>', filename='bank-logo.png')
    return True


def attach_run_evidence(db, job, account, balance, message):
    run_ids = {str(value) for value in (getattr(job, 'parent_job_id', None), getattr(balance, 'job_id', None)) if value}
    if not run_ids:
        return False
    import uuid
    from app.models.automation import AutomationJob
    frontier = set(run_ids)
    for _ in range(5):
        parents = list(db.scalars(select(AutomationJob).where(AutomationJob.tenant_id == account.tenant_id,
            AutomationJob.account_id == account.id, AutomationJob.id.in_([uuid.UUID(value) for value in frontier]))))
        frontier = {str(parent.parent_job_id) for parent in parents if parent.parent_job_id} - run_ids
        run_ids.update(frontier)
        if not frontier:
            break
    keys = [f"bank_observation:{account.id}"]
    if balance.source == "statement" and balance.source_ref:
        keys.append(f"statement_evidence:{balance.source_ref}")
    for row in db.scalars(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id, SystemSetting.key.in_(keys))):
        value = row.value or {}
        if value.get("job_id") not in run_ids:
            continue
        path, digest = value.get("image_path") or value.get("path"), value.get("image_sha256") or value.get("sha256")
        if not path or not digest:
            continue
        try:
            content = resolve("bank_evidence", account.tenant_id, path).read_bytes()
        except (OSError, ValueError):
            continue
        if len(content) > 8 * 1024 * 1024 or sha256_bytes(content) != digest or not content.startswith(b'\x89PNG\r\n\x1a\n'):
            continue
        html = message.get_body(preferencelist=('html',))
        if html is None:
            return False
        html.set_content(html.get_content().replace('</body>', '<p style="font:14px Arial;padding:20px">Verified account screenshot from this bank check</p><img src="cid:bank-run-evidence" alt="Verified bank account screen" style="max-width:100%;height:auto"></body>'), subtype='html')
        html.add_related(content, maintype='image', subtype='png', cid='<bank-run-evidence>', filename='verified-account-screen.png')
        job.payload = {**job.payload, 'evidence_attached': True, 'evidence_sha256': digest, 'evidence_run_id': value['job_id']}
        return True
    return False
