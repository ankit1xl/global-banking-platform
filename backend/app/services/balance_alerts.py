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


def evaluate(db, account, now=None, *, suppress_email_types=()):
    from app.balances.service import alert_balance
    now = now or datetime.now(UTC)
    cfg = settings_for(db, account)
    if not cfg.advanced_alerts or account.is_demo:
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
    key = f"balance_alert_state:{account.id}"
    state = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id, SystemSetting.key == key))
    previous = state.value if state else {}
    if fresh and cfg.alert_on_change and previous.get("amount") is not None and str(balance.amount) != previous["amount"]:
        conditions["balance_changed"] = None
    open_alerts = list(db.scalars(select(BalanceAlert).where(BalanceAlert.tenant_id == account.tenant_id,
        BalanceAlert.account_id == account.id, BalanceAlert.resolved_at.is_(None))))
    active = {a.alert_type: a for a in open_alerts}
    for kind, threshold in conditions.items():
        prior = active.get(kind)
        if prior and prior.threshold == threshold and now - prior.created_at < timedelta(minutes=cfg.cooldown_minutes):
            continue
        # Unchanged threshold breaches do not repeatedly send email, even after cooldown.
        if prior and prior.threshold == threshold and kind != "balance_changed":
            continue
        token = str(balance.id) if fresh else (balance.as_of.isoformat() if balance else "never")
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
            job, _ = enqueue(db, tenant_id=account.tenant_id, account_id=account.id, job_type="threshold_email",
                payload={"alert_id": str(event.id), "recipients": [str(r) for r in cfg.recipients]},
                idempotency_key=f"alert:{event.id}", trigger="pipeline")
            event.email_job_id = job.id
        from app.notifications.service import notify
        notify(db, tenant_id=account.tenant_id, type="low_balance" if kind != "stale" else "statement_missing",
            severity="warning", title=f"{kind.replace('_', ' ').title()}: {account.nickname}",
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


def send(ctx):
    from app.services.smtp import submit
    alert = ctx.db.scalar(select(BalanceAlert).where(BalanceAlert.id == uuid.UUID(ctx.job.payload["alert_id"]),
        BalanceAlert.tenant_id == ctx.job.tenant_id))
    account = ctx.db.scalar(select(BankAccount).where(BankAccount.id == alert.account_id, BankAccount.tenant_id == ctx.job.tenant_id))
    cfg = settings_for(ctx.db, account)
    if not cfg.email_enabled or not cfg.advanced_alerts or account.deleted_at is not None:
        return {"skipped": "Alert delivery disabled"}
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
    message["Subject"] = f"Balance alert: {alert.alert_type.replace('_', ' ')} — {account.nickname}"
    message["To"] = ", ".join(ctx.job.payload["recipients"])
    message["Message-ID"] = f"<alert-{alert.id}@meridian.local>"
    message.set_content(f"Account: {account.nickname} ({account.account_number_masked})\n"
        f"Condition: {alert.alert_type}\nThreshold: {alert.threshold}\nVerified balance at event: {alert.amount} {account.currency}\n"
        f"Recorded at: {alert.created_at.isoformat()}\n"
        "Stale alerts contain no current financial balance. Open the account to inspect evidence and timestamps.")
    ctx.progress(60, "Submitting balance alert to SMTP")
    submit(ctx.db, ctx.job.tenant_id, message, ctx.job.payload["recipients"], delivery_job=ctx.job)
    return {"email_sent": True, "alert_id": str(alert.id), "status": "accepted_by_smtp"}
