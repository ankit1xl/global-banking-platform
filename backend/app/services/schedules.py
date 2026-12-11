"""Named schedules share the existing collection pipeline and PostgreSQL queue."""
import uuid
from datetime import UTC, date, datetime, time, timedelta
from email.message import EmailMessage
from typing import Literal
from zoneinfo import ZoneInfo

from apscheduler.triggers.cron import CronTrigger
from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator
from sqlalchemy import select

from app.automation import queue
from app.core.errors import ValidationFailed
from app.models.banking import BankAccount
from app.models.schedules import Schedule, ScheduleAccount
from app.models.system import Report
from app.reports.builders import REPORT_TYPES


class ScheduleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120, pattern=r"^[^\r\n]+$")
    account_ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
    country: str = Field(pattern=r"^[A-Z]{2}$")
    timezone: str = Field(max_length=64)
    frequency: Literal["15_minutes", "30_minutes", "hourly", "6_hours", "daily", "weekly", "monthly", "custom"] = "daily"
    start_date: date
    start_time: time = time(8)
    end_date: date | None = None
    weekdays: list[int] = Field(default_factory=lambda: [0], max_length=7)
    month_day: int = Field(default=1, ge=1, le=31)
    cron: str = Field(default="0 8 * * *", max_length=100)
    window_start: time | None = None
    window_end: time | None = None
    enabled: bool = False
    paused: bool = False
    max_attempts: int = Field(default=4, ge=1, le=10)
    retry_delay_seconds: int = Field(default=60, ge=5, le=3600)
    timeout_seconds: int = Field(default=900, ge=60, le=7200)
    report_type: str = "daily"
    file_format: Literal["csv", "pdf", "xlsx"] = "pdf"
    recipients: list[EmailStr] = Field(default_factory=list, max_length=20)
    cc: list[EmailStr] = Field(default_factory=list, max_length=20)
    date_from: date | None = None
    date_to: date | None = None

    @model_validator(mode="after")
    def validate_schedule(self):
        try:
            ZoneInfo(self.timezone)
            trigger(self)
        except (ValueError, KeyError) as exc:
            raise ValueError("Invalid time zone or cron expression") from exc
        if self.end_date and self.end_date < self.start_date:
            raise ValueError("End date must follow start date")
        if self.date_from and self.date_to and self.date_to < self.date_from:
            raise ValueError("Report end date must follow start date")
        if any(d not in range(7) for d in self.weekdays) or (self.frequency == "weekly" and not self.weekdays):
            raise ValueError("Choose at least one valid day for a weekly schedule")
        if bool(self.window_start) != bool(self.window_end) or (self.window_start and self.window_start >= self.window_end):
            raise ValueError("Execution window must have a start before its end")
        if self.report_type not in REPORT_TYPES:
            raise ValueError("Unknown report type")
        return self


def trigger(c):
    tz = ZoneInfo(c.timezone)
    if c.frequency == "custom":
        return CronTrigger.from_crontab(c.cron, timezone=tz)
    args = {"minute": c.start_time.minute, "hour": c.start_time.hour}
    if c.frequency == "15_minutes":
        args = {"minute": f"{c.start_time.minute % 15}-59/15"}
    elif c.frequency == "30_minutes":
        args = {"minute": f"{c.start_time.minute % 30}-59/30"}
    elif c.frequency == "hourly":
        args = {"minute": c.start_time.minute}
    elif c.frequency == "6_hours":
        args = {"hour": f"{c.start_time.hour % 6}-23/6", "minute": c.start_time.minute}
    elif c.frequency == "weekly":
        args["day_of_week"] = ",".join(str(d) for d in c.weekdays)
    elif c.frequency == "monthly":
        args["day"] = c.month_day
    return CronTrigger(timezone=tz, **args)


def next_run(c, after=None):
    tz = ZoneInfo(c.timezone)
    lower = datetime.combine(c.start_date, c.start_time, tzinfo=tz).astimezone(UTC)
    cursor = max(after or datetime.now(UTC), lower)
    cron = trigger(c)
    # Bound the search for an impossible cron/window combination.
    for _ in range(4000):
        nxt = cron.get_next_fire_time(None, cursor)
        if nxt is None:
            return None
        utc = nxt.astimezone(UTC)
        local = utc.astimezone(tz)
        if c.end_date and local.date() > c.end_date:
            return None
        valid_wall_time = local.replace(tzinfo=None) == nxt.replace(tzinfo=None)
        if valid_wall_time and local.fold == 0 and (not c.window_start or c.window_start <= local.time() <= c.window_end):
            return utc
        cursor = utc + timedelta(seconds=1)
    raise ValueError("No execution falls within this window; adjust frequency or window")


def account_ids(db, schedule):
    return list(db.scalars(select(ScheduleAccount.account_id).where(ScheduleAccount.schedule_id == schedule.id)))


def serialise(db, s):
    return {"id": str(s.id), "kind": s.kind, **s.configuration, "name": s.name,
            "enabled": s.enabled, "paused": s.paused, "account_ids": [str(a) for a in account_ids(db, s)],
            "next_run_at": s.next_run_at, "last_run_at": s.last_run_at}


def enqueue_run(db, s, slot, manual=False):
    c = ScheduleInput.model_validate(s.configuration)
    key = f"named:{s.id}:{slot.isoformat()}"
    if s.kind == "report":
        job, _ = queue.enqueue(db, tenant_id=s.tenant_id, job_type="email_report", trigger="manual" if manual else "schedule",
            payload={"schedule_id": str(s.id), "configuration": s.configuration, "user_requested_delivery": manual,
                "retry_delay_seconds": c.retry_delay_seconds, "timeout_seconds": c.timeout_seconds},
            idempotency_key=key, max_attempts=c.max_attempts, created_by=s.created_by)
        return [str(job.id)]
    if manual:
        from app.automation.service import sync_account_now
        from app.models.automation import AutomationJob
        jobs = []
        for aid in account_ids(db, s):
            result = sync_account_now(db, s.tenant_id, s.created_by, aid)
            job = db.get(AutomationJob, uuid.UUID(result["job_id"]))
            if result["created"]:
                job.idempotency_key = f"{key}:{aid}"
                job.max_attempts = c.max_attempts
                job.payload = {**job.payload, "schedule_id": str(s.id), "retry_delay_seconds": c.retry_delay_seconds, "timeout_seconds": c.timeout_seconds}
            jobs.append(result["job_id"])
        return jobs
    from app.scheduler.scheduler import eligible_accounts
    from app.automation.browser_jobs import enqueue_saved_login
    eligible = {a.id: a for a in eligible_accounts(db, s.tenant_id, own_schedule=None)}
    jobs = []
    for aid in account_ids(db, s):
        account = eligible.get(aid)
        if account is None:
            continue
        result = enqueue_saved_login(db, account, s.created_by, trigger="manual" if manual else "schedule", idempotency_key=f"{key}:{aid}")
        if result is None:
            result = queue.enqueue(db, tenant_id=s.tenant_id, account_id=aid, job_type="collect_account",
                payload={"schedule_id": str(s.id), "retry_delay_seconds": c.retry_delay_seconds, "timeout_seconds": c.timeout_seconds}, idempotency_key=f"{key}:{aid}", max_attempts=c.max_attempts,
                trigger="manual" if manual else "schedule", created_by=s.created_by)
        if result[1]:
            result[0].max_attempts = c.max_attempts
            result[0].payload = {**result[0].payload, "schedule_id": str(s.id), "retry_delay_seconds": c.retry_delay_seconds, "timeout_seconds": c.timeout_seconds}
        jobs.append(str(result[0].id))
    return jobs


def tick(db, now):
    from app.services.tenancy import accessible
    for s in db.scalars(select(Schedule).where(Schedule.enabled.is_(True), Schedule.paused.is_(False)).with_for_update(skip_locked=True)):
        if not accessible(db, s.tenant_id):
            continue
        if s.kind == "automation":
            from app.models.automation import AutomationSettings
            master = db.scalar(select(AutomationSettings).where(AutomationSettings.tenant_id == s.tenant_id))
            if master is None or not master.master_enabled or master.paused:
                continue
        c = ScheduleInput.model_validate(s.configuration)
        if s.next_run_at is None:
            s.next_run_at = next_run(c, now)
        elif s.next_run_at <= now:
            from app.core.errors import AppError
            from app.integrations.base.adapter import ProviderError
            try:
                with db.begin_nested():
                    jobs = enqueue_run(db, s, s.next_run_at)
            except (AppError, ProviderError, ValueError):
                # A bank's configuration/session failure must not roll back other schedules.
                jobs = []
            if not jobs:
                queue.enqueue(db, tenant_id=s.tenant_id, job_type="schedule_unavailable", trigger="schedule",
                    payload={"schedule_id": str(s.id)}, idempotency_key=f"named:{s.id}:{s.next_run_at.isoformat()}:unavailable",
                    max_attempts=1, created_by=s.created_by)
                from app.notifications.service import notify
                notify(db, tenant_id=s.tenant_id, type="connection_failed", severity="warning",
                    title=f"No eligible accounts for {s.name}", body="Review account enablement, connection and authentication.",
                    link="/automation", dedupe_key=f"schedule-empty:{s.id}:{s.next_run_at.isoformat()}")
            s.last_run_at = now
            s.next_run_at = next_run(c, now + timedelta(seconds=1))


def email_report(ctx):
    from app.reports.service import generate_report
    from app.reports.renderers import MIME
    from app.statements.storage import resolve
    from app.services.smtp import submit
    c = ScheduleInput.model_validate(ctx.job.payload["configuration"])
    ids = list(dict.fromkeys(c.account_ids))
    found = list(ctx.db.scalars(select(BankAccount.id).where(BankAccount.tenant_id == ctx.job.tenant_id,
        BankAccount.id.in_(ids), BankAccount.deleted_at.is_(None))))
    if set(found) != set(ids):
        raise ValidationFailed("A report account is no longer accessible")
    # Keep generated report ID in the job payload so retries reuse the exact attachment.
    rep = ctx.db.scalar(select(Report).where(Report.id == uuid.UUID(ctx.job.payload["report_id"]),
        Report.tenant_id == ctx.job.tenant_id)) if ctx.job.payload.get("report_id") else None
    if rep is None:
        params = {"account_ids": [str(a) for a in ids]}
        if c.date_from:
            params["date_from"] = c.date_from.isoformat()
        if c.date_to:
            params["date_to"] = c.date_to.isoformat()
        local_date = datetime.now(ZoneInfo(c.timezone)).date()
        params["date"] = local_date.isoformat()
        if c.report_type == "weekly" and not c.date_to:
            params["date_to"] = local_date.isoformat()
        if c.report_type == "monthly":
            params["month"] = local_date.strftime("%Y-%m")
        rep = generate_report(ctx.db, tenant_id=ctx.job.tenant_id, report_type=c.report_type,
            file_format=c.file_format, params=params, user_id=ctx.job.created_by, trigger="schedule")
        ctx.job.payload = {**ctx.job.payload, "report_id": str(rep.id)}
        ctx.db.commit()
    message = EmailMessage()
    message["Subject"] = c.name + (" [DEMO DATA]" if rep.contains_demo_data else "")
    message["To"] = ", ".join(c.recipients)
    if c.cc:
        message["Cc"] = ", ".join(c.cc)
    message["Message-ID"] = f"<report-{ctx.job.id}@meridian.local>"
    message.set_content(f"{c.name}\nTime zone: {c.timezone}\nThe attached report contains database records."
        + ("\nDEMO DATA: synthetic records included." if rep.contains_demo_data else ""))
    mime = MIME[rep.file_format].split("/")
    path = resolve("reports", ctx.job.tenant_id, rep.storage_path)
    message.add_attachment(path.read_bytes(), maintype=mime[0], subtype=mime[1], filename=path.name)
    ctx.progress(60, "Submitting report attachment to SMTP")
    submit(ctx.db, ctx.job.tenant_id, message, list(dict.fromkeys([*c.recipients, *c.cc])), delivery_job=ctx.job)
    return {"email_sent": True, "report_id": str(rep.id), "status": "accepted_by_smtp"}


def unavailable(ctx):
    from app.automation.handlers import PermanentJobError
    raise PermanentJobError("No selected account was enabled and connected for collection; review account connection and authentication")
