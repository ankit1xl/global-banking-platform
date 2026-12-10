import uuid
from datetime import UTC, datetime
from importlib.resources import files

from fastapi import APIRouter
from pydantic import BaseModel, EmailStr
from sqlalchemy import delete, select

from app.api.deps import DB, Principal, require
from app.api.serializers import job as serialise_job
from app.audit.service import record as audit
from app.automation import queue
from app.core.errors import NotFound, ValidationFailed
from app.models.automation import AutomationJob
from app.models.banking import BankAccount
from app.models.schedules import Schedule, ScheduleAccount
from app.services import schedules as service, smtp

router = APIRouter(tags=["schedules"])


@router.get("/scheduler/health")
def scheduler_health(db: DB, p: Principal = require("automation:read")):
    from app.models.system import SystemSetting
    from datetime import timedelta
    from app.core.config import get_settings
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == p.tenant_id, SystemSetting.key == "scheduler_health"))
    stamp = datetime.fromisoformat(row.value["last_tick_at"]) if row else None
    return {"status": "healthy" if stamp and datetime.now(UTC) - stamp < timedelta(seconds=90) else "not_responding",
        "last_tick_at": stamp, "expected_interval_seconds": get_settings().scheduler_tick_seconds}


def permission(p, kind, write=False):
    from app.core.errors import Forbidden
    if (p.user.preferences or {}).get("account_ids") is not None:
        raise Forbidden("Organisation schedules require organisation-wide account access")
    if kind not in ("automation", "report"):
        raise NotFound("Schedule type not found")
    required = ("automation:manage" if write else "automation:read") if kind == "automation" else ("reports:write" if write else "reports:read")
    if not p.has(required):
        raise Forbidden("You do not have permission to manage these schedules")


def lookup(db, p, kind, schedule_id, write=False):
    permission(p, kind, write)
    row = db.scalar(select(Schedule).where(Schedule.id == schedule_id, Schedule.kind == kind,
        Schedule.tenant_id == p.tenant_id).with_for_update())
    if row is None:
        raise NotFound("Schedule not found")
    return row


@router.get("/schedule-options")
def options(p: Principal = require("accounts:read")):
    zones = {}
    for line in files("tzdata").joinpath("zoneinfo/zone.tab").read_text().splitlines():
        if line and not line.startswith("#"):
            fields = line.split("\t")
            for country in fields[0].split(","):
                zones.setdefault(country, []).append(fields[2])
    # ISO names bundled by the existing country model are supplemented by the IANA country catalogue.
    names = {}
    for line in files("tzdata").joinpath("zoneinfo/iso3166.tab").read_text().splitlines():
        if line and not line.startswith("#"):
            code, name = line.split("\t", 1)
            names[code] = name
    return {"countries": [{"code": code, "name": names.get(code, code), "timezones": sorted(tzs)}
                           for code, tzs in sorted(zones.items())]}


@router.get("/schedules/{kind}")
def list_schedules(kind: str, db: DB, p: Principal = require()):
    permission(p, kind)
    return [service.serialise(db, s) for s in db.scalars(select(Schedule).where(Schedule.kind == kind,
        Schedule.tenant_id == p.tenant_id).order_by(Schedule.created_at.desc()))]


def save(db, p, kind, body, row=None):
    permission(p, kind, True)
    ids = set(body.account_ids)
    found = set(db.scalars(select(BankAccount.id).where(BankAccount.id.in_(ids), BankAccount.tenant_id == p.tenant_id,
        BankAccount.deleted_at.is_(None))))
    if ids != found:
        raise ValidationFailed("Select accounts belonging to your organisation")
    if kind == "report" and not body.recipients:
        raise ValidationFailed("Add at least one report recipient")
    try:
        nxt = service.next_run(body)
    except ValueError as exc:
        raise ValidationFailed(str(exc)) from exc
    if row is None:
        row = Schedule(tenant_id=p.tenant_id, kind=kind, created_by=p.user_id)
        db.add(row)
    row.name, row.enabled, row.paused = body.name, body.enabled, body.paused
    row.configuration = body.model_dump(mode="json")
    row.next_run_at = nxt
    db.flush()
    db.execute(delete(ScheduleAccount).where(ScheduleAccount.schedule_id == row.id))
    for aid in ids:
        db.add(ScheduleAccount(schedule_id=row.id, account_id=aid))
    db.flush()
    audit(db, action="schedule.save", tenant_id=p.tenant_id, actor_user_id=p.user_id,
        entity_type="schedule", entity_id=row.id, meta={"kind": kind})
    return service.serialise(db, row)


@router.post("/schedules/{kind}", status_code=201)
def create(kind: str, body: service.ScheduleInput, db: DB, p: Principal = require()):
    return save(db, p, kind, body)


@router.put("/schedules/{kind}/{schedule_id}")
def update(kind: str, schedule_id: uuid.UUID, body: service.ScheduleInput, db: DB, p: Principal = require()):
    return save(db, p, kind, body, lookup(db, p, kind, schedule_id, True))


@router.delete("/schedules/{kind}/{schedule_id}")
def remove(kind: str, schedule_id: uuid.UUID, db: DB, p: Principal = require()):
    row = lookup(db, p, kind, schedule_id, True)
    active = db.scalar(select(AutomationJob.id).where(
        AutomationJob.tenant_id == p.tenant_id,
        AutomationJob.payload["schedule_id"].astext == str(schedule_id),
        AutomationJob.status.in_(("queued", "running", "retry_scheduled", "awaiting_user"))).limit(1))
    if active:
        raise ValidationFailed("Finish or cancel this schedule's current request before deleting it")
    db.execute(delete(ScheduleAccount).where(ScheduleAccount.schedule_id == row.id))
    audit(db, action="schedule.delete", tenant_id=p.tenant_id, actor_user_id=p.user_id,
          entity_type="schedule", entity_id=row.id, meta={"kind": kind, "name": row.name})
    db.delete(row)
    db.flush()
    return {"status": "deleted"}


@router.post("/schedules/{kind}/{schedule_id}/run", status_code=202)
def run(kind: str, schedule_id: uuid.UUID, db: DB, p: Principal = require()):
    row = lookup(db, p, kind, schedule_id, True)
    ids = service.enqueue_run(db, row, datetime.now(UTC), manual=True)
    if not ids:
        raise ValidationFailed("No selected account is enabled and connected for automatic collection; review account connection and authentication")
    return {"job_ids": ids, "status": "queued"}


@router.get("/schedules/{kind}/{schedule_id}/history")
def history(kind: str, schedule_id: uuid.UUID, db: DB, p: Principal = require()):
    lookup(db, p, kind, schedule_id)
    rows = db.scalars(select(AutomationJob).where(AutomationJob.tenant_id == p.tenant_id,
        AutomationJob.idempotency_key.startswith(f"named:{schedule_id}:"))
        .order_by(AutomationJob.created_at.desc()).limit(100))
    return [serialise_job(j) for j in rows]


@router.post("/schedules/report/{schedule_id}/preview")
def preview(schedule_id: uuid.UUID, db: DB, p: Principal = require("reports:write")):
    from app.reports.service import generate_report
    from app.api.serializers import report
    s = lookup(db, p, "report", schedule_id, True)
    c = service.ScheduleInput.model_validate(s.configuration)
    params = {"account_ids": [str(a) for a in c.account_ids]}
    if c.date_from:
        params["date_from"] = c.date_from.isoformat()
    if c.date_to:
        params["date_to"] = c.date_to.isoformat()
    return report(generate_report(db, tenant_id=p.tenant_id, report_type=c.report_type,
        file_format=c.file_format, params=params, user_id=p.user_id))


@router.get("/settings/email/smtp")
def get_smtp(db: DB, p: Principal = require("settings:manage")):
    return smtp.public(db, p.tenant_id)


@router.put("/settings/email/smtp")
def save_smtp(body: smtp.SMTPUpdate, db: DB, p: Principal = require("settings:manage")):
    smtp.save(db, p.tenant_id, body, p.user_id)
    audit(db, action="smtp.save", tenant_id=p.tenant_id, actor_user_id=p.user_id, after={"configured": True})
    return smtp.public(db, p.tenant_id)


@router.post("/settings/email/smtp/test")
def test_smtp(db: DB, p: Principal = require("settings:manage")):
    from app.integrations.base.adapter import ProviderError
    try:
        smtp.submit(db, p.tenant_id)
    except ProviderError as exc:
        audit(db, action="smtp.test", tenant_id=p.tenant_id, actor_user_id=p.user_id, outcome="failure", meta={"code": exc.code})
        db.commit()
        raise ValidationFailed(str(exc)) from None
    audit(db, action="smtp.test", tenant_id=p.tenant_id, actor_user_id=p.user_id, outcome="success")
    return {"status": "connection_verified"}


class TestEmail(BaseModel):
    recipient: EmailStr


@router.post("/settings/email/smtp/send-test", status_code=202)
def send_test(body: TestEmail, db: DB, p: Principal = require("settings:manage")):
    job, _ = queue.enqueue(db, tenant_id=p.tenant_id, job_type="smtp_test",
        payload={"recipient": str(body.recipient), "user_requested_delivery": True}, created_by=p.user_id)
    return {"job_id": str(job.id), "status": "queued"}


@router.get("/settings/email/history")
def deliveries(db: DB, p: Principal = require("settings:manage")):
    return [serialise_job(j) for j in db.scalars(select(AutomationJob).where(AutomationJob.tenant_id == p.tenant_id,
        AutomationJob.job_type.in_(("smtp_test", "email_report", "balance_email", "low_balance_email", "threshold_email", "invitation_email")))
        .order_by(AutomationJob.created_at.desc()).limit(100))]


@router.get("/accounts/{account_id}/balance-alert-history")
def alert_history(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read")):
    from app.models.schedules import BalanceAlert
    from app.services.banking import get_account
    get_account(db, p.tenant_id, account_id)
    rows = db.scalars(select(BalanceAlert).where(BalanceAlert.account_id == account_id, BalanceAlert.tenant_id == p.tenant_id)
        .order_by(BalanceAlert.created_at.desc()).limit(100))
    result = []
    for a in rows:
        j = db.get(AutomationJob, a.email_job_id) if a.email_job_id else None
        result.append({"id": str(a.id), "type": a.alert_type, "threshold": str(a.threshold) if a.threshold is not None else None,
            "amount": str(a.amount) if a.amount is not None else None,
            "created_at": a.created_at, "resolved_at": a.resolved_at, "recipients": j.payload.get("recipients", []) if j else [],
            "delivery_status": "accepted_by_smtp" if j and j.result.get("email_sent") else "skipped" if j and j.result.get("skipped") else j.status if j else "not_queued"})
    return result
