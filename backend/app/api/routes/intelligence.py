import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, File, Form, Query, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select

from app.api.deps import DB, Principal, require
from app.api.serializers import page as paged
from app.audit.service import record
from app.automation.queue import enqueue
from app.core.config import get_settings
from app.core.errors import Conflict, NotFound, ValidationFailed
from app.models import StatementAnalysis, StatementFile
from app.services import intelligence as service
from app.services.banking import get_account
from app.services.tenancy import capacity
from app.statements import storage
from app.statements.detect import detect_format

router = APIRouter(prefix="/statement-intelligence", tags=["statement intelligence"])


def serialise(row):
    return {"id": str(row.id), "account_id": str(row.account_id), "status": row.status, "result": row.result, "error": row.error,
            "created_at": row.created_at, "statement_id": str(row.statement_id) if row.statement_id else None,
            "job_id": str(row.job_id) if row.job_id else None, "external_consent": row.external_consent}


def get(db, tenant_id, analysis_id, lock=False):
    q = select(StatementAnalysis).where(StatementAnalysis.id == analysis_id, StatementAnalysis.tenant_id == tenant_id)
    row = db.scalar(q.with_for_update() if lock else q)
    if row is None:
        raise NotFound("Document analysis not found")
    return row


@router.get("/configuration")
def configuration(db: DB, p: Principal = require("statements:read")):
    return service.public_config(db, p.tenant_id)


@router.put("/configuration")
def configure(body: service.AISettings, db: DB, p: Principal = require("settings:manage")):
    result = service.save_config(db, p.tenant_id, body, p.user_id)
    record(db, action="intelligence.configure", tenant_id=p.tenant_id, actor_user_id=p.user_id,
           after={"provider": body.provider, "model": body.model, "external_processing_enabled": body.external_processing_enabled})
    return result


@router.get("")
def analyses(db: DB, p: Principal = require("statements:read"), account_id: uuid.UUID | None = None,
             status: str | None = None, page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)):
    q = select(StatementAnalysis).where(StatementAnalysis.tenant_id == p.tenant_id)
    if account_id:
        q = q.where(StatementAnalysis.account_id == account_id)
    if status:
        q = q.where(StatementAnalysis.status.in_(("needs_review", "needs_ocr", "failed")) if status == "review" else StatementAnalysis.status == status)
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    return paged([serialise(r) for r in db.scalars(q.order_by(StatementAnalysis.created_at.desc()).offset((page-1)*page_size).limit(page_size))], total, page, page_size)


@router.post("/upload", status_code=202)
async def upload(db: DB, account_id: uuid.UUID = Form(...), file: UploadFile = File(...), external_consent: bool = Form(False),
                 consent_provider: str = Form("", max_length=40), consent_model: str = Form("", max_length=120),
                 p: Principal = require("statements:write")):
    account = get_account(db, p.tenant_id, account_id)
    content = await file.read(get_settings().max_upload_mb*1024*1024 + 1)
    if not content or len(content) > get_settings().max_upload_mb*1024*1024:
        raise ValidationFailed("Document is empty or exceeds the upload size limit")
    if content.startswith(b'\x89PNG\r\n\x1a\n'):
        fmt, mime = "png", "image/png"
    elif content.startswith(b'\xff\xd8\xff'):
        fmt, mime = "jpeg", "image/jpeg"
    else:
        detected = detect_format(content, file.filename or "")
        fmt, mime = detected.format, detected.mime
    if fmt not in ("pdf", "csv", "xlsx", "xls", "png", "jpeg"):
        raise ValidationFailed("Upload a PDF, PNG/JPEG image, CSV or Excel statement")
    cfg = service.public_config(db, p.tenant_id)
    if external_consent and not cfg["configured"]:
        raise ValidationFailed("Configure an enabled AI provider and model before allowing external processing")
    if external_consent and (consent_provider, consent_model) != (cfg["provider"], cfg["model"]):
        raise ValidationFailed("The AI provider or model changed. Reload and authorise the current provider before uploading")
    sha = storage.sha256_bytes(content)
    capacity(db, p.tenant_id, "statement_storage_bytes", 0)
    stored = db.scalar(select(StatementFile).where(StatementFile.tenant_id == p.tenant_id, StatementFile.sha256 == sha))
    if not stored:
        capacity(db, p.tenant_id, "statement_storage_bytes", len(content))
        _, path = storage.save_statement_file(p.tenant_id, content, fmt)
        from pathlib import PurePath
        stored = StatementFile(tenant_id=p.tenant_id, sha256=sha, original_filename=PurePath(file.filename or "statement").name[:255],
            storage_path=path, size_bytes=len(content), detected_format=fmt, mime_type=mime)
        db.add(stored)
        db.flush()
    duplicate = db.scalar(select(StatementAnalysis).where(StatementAnalysis.tenant_id == p.tenant_id,
        StatementAnalysis.account_id == account.id, StatementAnalysis.file_id == stored.id, StatementAnalysis.status.not_in(("failed", "rejected", "needs_ocr"))).limit(1))
    if duplicate:
        previous = duplicate.external_consent or {}
        if duplicate.status in ("queued", "approved") or (previous.get("allowed", False), previous.get("provider"), previous.get("model")) == (external_consent, cfg["provider"], cfg["model"]):
            return serialise(duplicate)
    row = StatementAnalysis(tenant_id=p.tenant_id, account_id=account.id, file_id=stored.id, status="queued", requested_by=p.user_id,
        external_consent={"allowed": external_consent, "provider": cfg["provider"], "model": cfg["model"], "user_id": str(p.user_id), "at": datetime.now(UTC).isoformat()})
    db.add(row)
    db.flush()
    job, _ = enqueue(db, tenant_id=p.tenant_id, account_id=account.id, job_type="analyse_statement",
        payload={"analysis_id": str(row.id)}, idempotency_key=f"analysis:{row.id}", created_by=p.user_id, max_attempts=1)
    row.job_id = job.id
    record(db, action="intelligence.upload", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_id=row.id,
           after={"external_consent": row.external_consent, "sha256": sha})
    return serialise(row)


@router.get("/{analysis_id}")
def detail(analysis_id: uuid.UUID, db: DB, p: Principal = require("statements:read")):
    return serialise(get(db, p.tenant_id, analysis_id))


@router.get("/{analysis_id}/file")
def original(analysis_id: uuid.UUID, db: DB, p: Principal = require("statements:read")):
    row = get(db, p.tenant_id, analysis_id)
    file = db.get(StatementFile, row.file_id)
    if file.tenant_id != p.tenant_id:
        raise NotFound("Original document not found")
    record(db, action="intelligence.download", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_id=row.id)
    db.commit()
    return FileResponse(storage.resolve("statements", p.tenant_id, file.storage_path), filename=file.original_filename,
        media_type=file.mime_type, headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.post("/{analysis_id}/review")
def review(analysis_id: uuid.UUID, body: service.Review, db: DB, p: Principal = require("statements:write")):
    from app.models import Organization
    db.scalar(select(Organization.id).where(Organization.id == p.tenant_id).with_for_update(key_share=True))
    row = get(db, p.tenant_id, analysis_id, True)
    result = service.approve(db, row, body, get_account(db, p.tenant_id, row.account_id), p.user_id)
    record(db, action=f"intelligence.{body.decision}", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_id=row.id,
           meta={"note": body.review_note, "statement_id": result.get("statement_id")})
    return result


class Rejection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str = Field(min_length=3, max_length=1000)


@router.post("/{analysis_id}/reject")
def reject(analysis_id: uuid.UUID, body: Rejection, db: DB, p: Principal = require("statements:write")):
    row = get(db, p.tenant_id, analysis_id, True)
    if row.status in ("approved", "rejected", "queued"):
        raise Conflict("This document cannot be rejected in its current state")
    row.status, row.reviewed_by = "rejected", p.user_id
    record(db, action="intelligence.reject", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_id=row.id, meta={"reason": body.reason})
    return {"status": "rejected"}
