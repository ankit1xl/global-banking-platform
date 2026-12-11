"""Stateful threshold transitions; only fresh verified evidence drives financial alerts."""
import uuid
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage

from sqlalchemy import select

from app.automation.queue import enqueue
from app.models.banking import BankAccount
from app.models.schedules import BalanceAlert
from app.models.system import SystemSetting
from app.services.monitoring import settings_for


def evaluate(db, account, now=None, *, suppress_email_types=(), force=False, run_job_id=None):
    from app.balances.service import alert_balance
    now = now or datetime.now(UTC)
    cfg = settings_for(db, account)
    if (not cfg.advanced_alerts and not cfg.custom_rules and not force) or account.is_demo:
        return
    db.execute(select(BankAccount.id).where(BankAccount.id == account.id).with_for_update())
    balance = alert_balance(db, account)
    fresh = balance and balance.currency == account.currency and timedelta(0) <= now - balance.as_of <= timedelta(hours=cfg.stale_after_hours)
    if balance and balance.verification_status not in ("provider_reported", "statement_derived", "bank_page_observed"):
        fresh = False
    conditions = {}
    if not fresh:
        if cfg.alert_on_stale:
            conditions["stale"] = None
    else:
        lower = cfg.target_balance if cfg.target_balance is not None else account.low_balance_threshold
        if cfg.alert_below_target and lower is not None and balance.amount < lower:
            conditions["below_target"] = lower
        if cfg.alert_below_target and cfg.target_balance is not None and account.low_balance_threshold is not None and account.low_balance_threshold != lower and balance.amount < account.low_balance_threshold:
            conditions["below_minimum"] = account.low_balance_threshold
        upper = cfg.maximum_balance if cfg.maximum_balance is not None else cfg.target_balance
        if cfg.alert_above_target and upper is not None and balance.amount > upper:
            conditions["above_target"] = upper
    custom = {f"custom:{r.id}": r for r in cfg.custom_rules if r.enabled}
    if fresh:
        for kind, rule in custom.items():
            if (rule.condition == "below" and balance.amount < rule.threshold) or (rule.condition == "above" and balance.amount > rule.threshold):
                conditions[kind] = rule.threshold
    key = f"balance_alert_state:{account.id}"
    state = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id, SystemSetting.key == key))
    previous = state.value if state else {}
    if fresh and cfg.alert_on_change and previous.get("amount") is not None and str(balance.amount) != previous["amount"]:
        conditions["balance_changed"] = None
    open_alerts = list(db.scalars(select(BalanceAlert).where(BalanceAlert.tenant_id == account.tenant_id,
        BalanceAlert.account_id == account.id, BalanceAlert.resolved_at.is_(None))))
    active = {a.alert_type: a for a in open_alerts}
    latest_job = None
    for kind, threshold in conditions.items():
        prior = active.get(kind)
        if prior and prior.email_job_id:
            from app.models.automation import AutomationJob
            latest_job = db.get(AutomationJob, prior.email_job_id)
        if prior and prior.threshold == threshold and now - prior.created_at < timedelta(minutes=cfg.cooldown_minutes) and not (kind in custom and cfg.repeat_notifications and run_job_id):
            continue
        # Unchanged threshold breaches do not repeatedly send email, even after cooldown.
        if prior and prior.threshold == threshold and kind != "balance_changed" and not (kind in custom and cfg.repeat_notifications and run_job_id):
            continue
        token = str(balance.id) if fresh else (balance.as_of.isoformat() if balance else "never")
        if kind in custom and cfg.repeat_notifications and run_job_id:
            token = str(run_job_id)
        dedupe = f"{account.id}:{kind}:{token}:{threshold}"
        if db.scalar(select(BalanceAlert.id).where(BalanceAlert.tenant_id == account.tenant_id, BalanceAlert.dedupe_key == dedupe)):
            continue
        if prior:
            prior.resolved_at = now
        event = BalanceAlert(tenant_id=account.tenant_id, account_id=account.id,
            balance_id=balance.id if fresh else None, alert_type=kind, threshold=threshold,
            amount=balance.amount if fresh else None, dedupe_key=dedupe)
        db.add(event)
        db.flush()
        if cfg.email_enabled and kind not in suppress_email_types:
            basic = kind == "below_target" and threshold == account.low_balance_threshold
            payload = {"alert_id": str(event.id), "recipients": [str(r) for r in cfg.recipients]}
            if kind in custom:
                payload.update({"alert_name": custom[kind].name, "severity": custom[kind].severity, "condition": custom[kind].condition})
            if basic:
                payload["balance_id"] = str(balance.id)
                payload["automation_run_key"] = f"transition:{event.id}"
                if run_job_id:
                    payload["target_alert_required"] = True
            job, _ = enqueue(db, tenant_id=account.tenant_id, account_id=account.id, job_type="balance_email" if basic else "threshold_email",
                payload=payload, parent_job_id=run_job_id,
                idempotency_key=f"alert:{event.id}", trigger="pipeline")
            event.email_job_id = job.id
            latest_job = job
        from app.notifications.service import notify
        notify(db, tenant_id=account.tenant_id, type="low_balance" if kind != "stale" else "statement_missing",
            severity="error" if kind in custom and custom[kind].severity in ("critical", "emergency") else "warning", title=f"{custom[kind].name if kind in custom else kind.replace('_', ' ').title()}: {account.nickname}",
            body="Balance evidence is missing or stale." if kind == "stale" else f"Verified balance: {balance.amount} {account.currency}; threshold: {threshold}",
            link=f"/accounts/{account.id}", entity_type="bank_account", entity_id=account.id, dedupe_key=f"alert:{event.id}")
    if fresh:
        for event in open_alerts:
            if event.alert_type in conditions or event.alert_type == "balance_changed":
                continue
            event.resolved_at = now
            if cfg.recovery_notifications:
                recovery = BalanceAlert(tenant_id=account.tenant_id, account_id=account.id, balance_id=balance.id,
                    alert_type="recovery", threshold=event.threshold, amount=balance.amount,
                    dedupe_key=f"recovery:{event.id}", resolved_at=now)
                db.add(recovery)
                db.flush()
                if cfg.email_enabled and "recovery" not in suppress_email_types:
                    job, _ = enqueue(db, tenant_id=account.tenant_id, account_id=account.id, job_type="threshold_email",
                        payload={"alert_id": str(recovery.id), "recipients": [str(r) for r in cfg.recipients]},
                        idempotency_key=f"alert:{recovery.id}", trigger="pipeline")
                    recovery.email_job_id = job.id
    if state is None:
        state = SystemSetting(tenant_id=account.tenant_id, key=key)
        db.add(state)
    state.value = {"amount": str(balance.amount) if fresh else previous.get("amount"), "checked_at": now.isoformat()}
    db.flush()
    return latest_job


def send(ctx):
    from app.services.account_mail import submit_message
    alert = ctx.db.scalar(select(BalanceAlert).where(BalanceAlert.id == uuid.UUID(ctx.job.payload["alert_id"]),
        BalanceAlert.tenant_id == ctx.job.tenant_id))
    account = ctx.db.scalar(select(BankAccount).where(BankAccount.id == alert.account_id, BankAccount.tenant_id == ctx.job.tenant_id))
    cfg = settings_for(ctx.db, account)
    if not cfg.email_enabled or account.deleted_at is not None:
        return {"skipped": "Alert delivery disabled"}
    if alert.alert_type.startswith("custom:"):
        rule = next((r for r in cfg.custom_rules if f"custom:{r.id}" == alert.alert_type), None)
        if rule is None or not rule.enabled or rule.threshold != alert.threshold:
            return {"skipped": "Custom alert removed, disabled or changed"}
    if alert.resolved_at and alert.alert_type != "recovery":
        return {"skipped": "Alert condition resolved before delivery"}
    if alert.alert_type != "stale":
        from app.balances.service import alert_balance
        latest = alert_balance(ctx.db, account)
        if latest is None or latest.is_demo or latest.currency != account.currency or not timedelta(0) <= datetime.now(UTC) - latest.as_of <= timedelta(hours=cfg.stale_after_hours):
            return {"skipped": "No fresh verified balance available at delivery"}
        if latest.id != alert.balance_id:
            return {"skipped": "A newer balance superseded this notification"}
    message = EmailMessage()
    message["Subject"] = f"{ctx.job.payload.get('severity', 'Balance alert').upper()}: {ctx.job.payload.get('alert_name', alert.alert_type.replace('_', ' '))} | {account.institution.name} | {account.nickname}"
    message["To"] = ", ".join(ctx.job.payload["recipients"])
    message["Message-ID"] = f"<alert-{alert.id}@meridian.local>"
    message.set_content(f"Account: {account.nickname} ({account.account_number_masked})\n"
        f"Condition: {ctx.job.payload.get('alert_name', alert.alert_type)}\nThreshold: {alert.threshold}\nVerified balance at event: {alert.amount} {account.currency}\n"
        f"Recorded at: {alert.created_at.isoformat()}\n"
        "Stale alerts contain no current financial balance. Open the account to inspect evidence and timestamps.")
    if alert.alert_type != "stale":
        from types import SimpleNamespace
        from app.notifications.balance_template import balance_html
        view = SimpleNamespace(nickname=account.nickname, account_number_masked=account.account_number_masked,
            timezone=account.timezone, country_code=account.country_code, account_type=account.account_type,
            holder_name=account.holder_name, institution=account.institution,
            low_balance_threshold=alert.threshold if alert.threshold is not None else account.low_balance_threshold or 0)
        label = ctx.job.payload.get("alert_name", alert.alert_type.replace("_", " ").title())
        message.add_alternative(balance_html(view, latest, below_target=latest.amount < view.low_balance_threshold, alert_name=label, severity=ctx.job.payload.get("severity")), subtype="html")
        from app.notifications.evidence import attach_run_evidence, attach_bank_logo
        attach_bank_logo(ctx.db, account, message)
        attach_run_evidence(ctx.db, ctx.job, account, latest, message)
    ctx.progress(60, "Submitting balance alert to SMTP")
    submit_message(ctx.db, account, message, ctx.job.payload["recipients"], ctx.job)
    return {"email_sent": True, "alert_id": str(alert.id), "status": "accepted_by_smtp"}
