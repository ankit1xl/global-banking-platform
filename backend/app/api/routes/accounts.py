from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Query, Response
from sqlalchemy import func, select

from app.api import serializers as S
from app.api.deps import DB, Principal, require
from app.audit.service import record as audit
from app.automation import service as automation_svc
from app.automation.service import set_account_automation
from app.automation.state import views_for
from app.integrations.methods import methods_for
from app.balances.service import latest_balances
from app.core.errors import ValidationFailed
from app.integrations.base.adapter import ProviderError
from app.integrations.registry import get_adapter
from app.models.automation import AutomationJob
from app.models.banking import AccountBalance, AccountConsent, BankAccount, BankConnection, ExchangeRate
from app.models.statements import Statement
from app.models.transactions import Transaction
from app.schemas.requests import (AccountAutomationAction, AccountCreate, AccountUpdate, AuthorizationStart,
                                  ConnectionMethodChange, DemoScenarioRequest, ExchangeRateCreate,
                                  GoCardlessRequisitionRequest, PlaidExchangeRequest, ToggleRequest)
from app.services import banking
from app.services import connections as conn_svc

router = APIRouter(tags=["accounts"])

from app.services.monitoring import MonitoringSettings, MonitoringUpdate  # noqa: E402
from app.services.account_mail import MailUpdate  # noqa: E402


@router.get("/accounts/{account_id}/statement-password")
def statement_password_status(account_id: uuid.UUID, db: DB, p: Principal = require("statements:read")) -> dict:
    from app.models.system import SystemSetting
    from app.statements.access import key_for
    account = banking.get_account(db, p.tenant_id, account_id)
    saved = db.scalar(select(SystemSetting.id).where(SystemSetting.tenant_id == p.tenant_id,
        SystemSetting.key == key_for(account))) is not None
    return {"password_saved": saved}


@router.delete("/accounts/{account_id}/statement-password", status_code=204)
def forget_statement_password(account_id: uuid.UUID, db: DB, p: Principal = require("statements:write")):
    from sqlalchemy import delete, or_
    from app.models.system import SystemSetting
    from app.statements.access import key_for
    account = banking.get_account(db, p.tenant_id, account_id)
    key = key_for(account)
    db.execute(delete(SystemSetting).where(SystemSetting.tenant_id == p.tenant_id,
        or_(SystemSetting.key == key, SystemSetting.key.startswith(key + ":"))))
    audit(db, action="account.statement_password.forget", tenant_id=p.tenant_id, actor_user_id=p.user_id,
          entity_type="bank_account", entity_id=account.id, ip=p.ip)


@router.get("/accounts/{account_id}/mail-settings")
def get_mail_settings(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:write")) -> dict:
    from app.services.account_mail import public_settings
    account = banking.get_account(db, p.tenant_id, account_id)
    return public_settings(db, account)


@router.put("/accounts/{account_id}/mail-settings")
def update_mail_settings(account_id: uuid.UUID, body: MailUpdate, db: DB,
                         p: Principal = require("accounts:write")) -> dict:
    from app.services.account_mail import public_settings, save_mail
    account = banking.get_account(db, p.tenant_id, account_id)
    save_mail(db, account, body, p.user_id)
    audit(db, action="account.mail_settings.update", tenant_id=p.tenant_id, actor_user_id=p.user_id,
          entity_type="bank_account", entity_id=account.id, after={"configured": True}, ip=p.ip)
    return public_settings(db, account)


@router.post("/accounts/{account_id}/send-balance-report", status_code=202)
def send_balance_report(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:write")) -> dict:
    from app.balances.service import fresh_alert_balance
    from app.services.monitoring import settings_for
    from app.services.account_mail import ready
    from app.automation.queue import enqueue
    account=banking.get_account(db,p.tenant_id,account_id)
    monitoring=settings_for(db,account)
    if account.is_demo or not monitoring.email_enabled or account.low_balance_threshold is None:
        raise ValidationFailed("Enable this real account's balance alerts and set its target first")
    if not ready(db,account):
        raise ValidationFailed("Save this account's SMTP sender settings first")
    balance=fresh_alert_balance(db,account)
    if balance is None:
        raise ValidationFailed("No verified balance is available. Complete a bank check or validate a statement first")
    active=db.scalar(select(AutomationJob).where(AutomationJob.tenant_id==p.tenant_id,
        AutomationJob.account_id==account.id,AutomationJob.job_type.in_(("balance_email","low_balance_email")),
        AutomationJob.status.in_(("queued","running","retry_scheduled","awaiting_user")),
        AutomationJob.payload["balance_id"].astext==str(balance.id)).with_for_update().limit(1))
    if active:
        if active.status!="running":
            from app.automation.queue import now
            active.trigger="manual"
            active.payload={**(active.payload or {}),"user_requested_delivery":True}
            active.status="queued"
            active.run_after=now()
        audit(db,action="account.balance_email.request",tenant_id=p.tenant_id,actor_user_id=p.user_id,
            entity_type="bank_account",entity_id=account.id,meta={"job_id":str(active.id),"coalesced":True})
        return {"job_id":str(active.id),"created":False,"status":active.status,"balance_as_of":balance.as_of}
    job,created=enqueue(db,tenant_id=p.tenant_id,account_id=account.id,job_type="balance_email",
        payload={"balance_id":str(balance.id),"user_requested_delivery":True},trigger="manual",created_by=p.user_id,
        idempotency_key=f"manual-balance:{account.id}:{balance.id}:{datetime.now(UTC):%Y%m%d%H%M}")
    audit(db,action="account.balance_email.request",tenant_id=p.tenant_id,actor_user_id=p.user_id,
        entity_type="bank_account",entity_id=account.id,meta={"job_id":str(job.id),"balance_id":str(balance.id)})
    return {"job_id":str(job.id),"created":created,"status":job.status,"balance_as_of":balance.as_of}


@router.get("/accounts/{account_id}/balance-email-preview")
def balance_email_preview(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read")):
    from fastapi.responses import HTMLResponse
    from app.balances.service import fresh_alert_balance
    from app.notifications.balance_template import balance_html
    account = banking.get_account(db, p.tenant_id, account_id)
    balance = fresh_alert_balance(db, account)
    if balance is None or account.low_balance_threshold is None:
        raise ValidationFailed("Run a verified bank check and set a minimum balance target before previewing the email")
    return HTMLResponse(balance_html(account, balance, below_target=balance.amount < account.low_balance_threshold),
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/accounts/{account_id}/bank-observation")
def bank_observation(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read")) -> dict:
    from decimal import Decimal
    from app.models.system import SystemSetting
    account = banking.get_account(db, p.tenant_id, account_id)
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == p.tenant_id,
        SystemSetting.key == f"bank_observation:{account.id}"))
    if row is None:
        return {"available": False, "screenshot_available": False, "target": S.money(account.low_balance_threshold)}
    value = row.value
    from app.statements.storage import resolve, sha256_bytes
    image_available=False
    if value.get("image_path") and value.get("image_sha256"):
        try:
            image_available=sha256_bytes(resolve("bank_evidence",p.tenant_id,value["image_path"]).read_bytes())==value["image_sha256"]
        except Exception:
            pass
    below = Decimal(value["amount"]) < account.low_balance_threshold if account.low_balance_threshold is not None else None
    return {"available": True, "amount": value["amount"], "currency": value["currency"],
        "balance_type": value["balance_type"], "captured_at": value["captured_at"], "source": value["source"],
        "screenshot_available": image_available, "screenshot_error": None if image_available else "Saved screenshot is unavailable or failed verification. Run a new bank check.",
        "target": S.money(account.low_balance_threshold), "below_target": below}


@router.get("/accounts/{account_id}/bank-observation/screenshot")
def bank_observation_screenshot(account_id: uuid.UUID, db: DB, p: Principal = require("statements:read")):
    from fastapi.responses import FileResponse
    from app.models.system import SystemSetting
    from app.statements.storage import resolve, sha256_bytes
    from app.core.errors import NotFound
    account = banking.get_account(db, p.tenant_id, account_id)
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == p.tenant_id,
        SystemSetting.key == f"bank_observation:{account.id}"))
    if row is None or not row.value.get("image_path"):
        raise NotFound("No bank screenshot saved for this account")
    path = resolve("bank_evidence", p.tenant_id, row.value["image_path"])
    if sha256_bytes(path.read_bytes()) != row.value.get("image_sha256"):
        raise ValidationFailed("Bank screenshot integrity check failed")
    return FileResponse(path, media_type="image/png", filename="bank-statement-screen.png",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/accounts/{account_id}/monitoring")
def get_monitoring(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read")) -> dict:
    from app.services.monitoring import settings_for
    from app.services.account_mail import ready
    account = banking.get_account(db, p.tenant_id, account_id)
    latest_mail = db.scalar(select(AutomationJob).where(AutomationJob.tenant_id == p.tenant_id,
        AutomationJob.account_id == account.id, AutomationJob.job_type.in_(("balance_email", "low_balance_email", "threshold_email")))
        .order_by(AutomationJob.created_at.desc()).limit(1))
    delivery = None if latest_mail is None else {
        "status": latest_mail.status, "sent": bool((latest_mail.result or {}).get("email_sent")),
        "skipped": (latest_mail.result or {}).get("skipped"),
        "finished_at": latest_mail.finished_at, "error": latest_mail.error_message,
    }
    return {**settings_for(db, account).model_dump(mode="json"), "email_configured": ready(db, account),
            "latest_email": delivery}


@router.put("/accounts/{account_id}/monitoring")
def update_monitoring(account_id: uuid.UUID, body: MonitoringUpdate, db: DB,
                      p: Principal = require("accounts:write")) -> dict:
    from app.services.monitoring import save_settings
    from app.services.account_mail import ready
    account = banking.get_account(db, p.tenant_id, account_id)
    settings = MonitoringSettings.model_validate(body.model_dump(exclude={"low_balance_threshold"}))
    save_settings(db, account, settings, p.user_id)
    if not settings.email_enabled:
        from sqlalchemy import update
        db.execute(update(AutomationJob).where(AutomationJob.tenant_id == p.tenant_id, AutomationJob.account_id == account.id,
            AutomationJob.job_type.in_(("balance_email", "low_balance_email", "threshold_email")),
            AutomationJob.status.in_(("queued", "retry_scheduled", "awaiting_user"))).values(status="cancelled", cancel_requested=True, finished_at=datetime.now(UTC)))
    if "low_balance_threshold" in body.model_fields_set:
        account.low_balance_threshold = body.low_balance_threshold
    if account.low_balance_threshold is not None and not account.is_demo:
        from app.services.monitoring import ensure_target_emails
        settings = ensure_target_emails(db, account, p.user_id)
    if settings.email_enabled and not settings.recipients and settings.use_default_recipient:
        from app.services.monitoring import target_recipients
        recipients = target_recipients(db, account, p.user_id)
        if not recipients:
            raise ValidationFailed("Add an alert email recipient or configure an organisation default")
        settings = settings.model_copy(update={"recipients": recipients})
        save_settings(db, account, settings, p.user_id)
    if settings.email_enabled and account.low_balance_threshold is None and not settings.advanced_alerts and not settings.custom_rules:
        raise ValidationFailed("Set this account's minimum balance target before enabling balance emails")
    db.flush()
    from app.balances.service import check_low_balance
    check_low_balance(db, account)
    audit(db, action="account.monitoring.update", tenant_id=p.tenant_id, actor_user_id=p.user_id,
          entity_type="bank_account", entity_id=account.id, after={**settings.model_dump(mode="json"), "low_balance_threshold": S.money(account.low_balance_threshold)}, ip=p.ip)
    return {**settings.model_dump(mode="json"), "email_configured": ready(db, account)}


@router.get("/accounts")
def list_accounts(db: DB, p: Principal = require("accounts:read"), q: str | None = Query(None, max_length=100),
                  currency: str | None = None, country: str | None = None, health: str | None = None,
                  demo: bool | None = None) -> list[dict]:
    query = select(BankAccount).where(BankAccount.tenant_id == p.tenant_id, BankAccount.deleted_at.is_(None))
    if q:
        query = query.where(BankAccount.nickname.ilike(f"%{q}%"))
    if currency:
        query = query.where(BankAccount.currency == currency.upper())
    if country:
        query = query.where(BankAccount.country_code == country.upper())
    if health:
        query = query.where(BankAccount.connection_health == health)
    if demo is not None:
        query = query.where(BankAccount.is_demo.is_(demo))
    accs = db.scalars(query.order_by(BankAccount.nickname)).all()
    bal = latest_balances(db, p.tenant_id, [a.id for a in accs]) if accs else []
    by: dict[uuid.UUID, list] = {}
    for b in bal:
        by.setdefault(b.account_id, []).append(b)
    views = views_for(db, p.tenant_id, list(accs))
    return [S.account(a, by.get(a.id), views.get(a.id)) for a in accs]


def _full(db, p, a: BankAccount) -> dict:
    return S.account(a, latest_balances(db, p.tenant_id, [a.id]), views_for(db, p.tenant_id, [a]).get(a.id))


@router.post("/accounts", status_code=201)
def create_account(body: AccountCreate, db: DB, p: Principal = require("accounts:write")) -> dict:
    acc = banking.create_account(db, p, body)
    db.refresh(acc)
    return _full(db, p, acc)


@router.get("/accounts/{account_id}")
def get_account(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read")) -> dict:
    a = banking.get_account(db, p.tenant_id, account_id)
    out = _full(db, p, a)
    from app.balances.service import alert_balance
    verified = alert_balance(db, a)
    previous = None
    if verified and not a.is_demo:
        previous = db.scalar(select(AccountBalance).where(AccountBalance.tenant_id == p.tenant_id,
            AccountBalance.account_id == a.id, AccountBalance.balance_type == verified.balance_type,
            AccountBalance.currency == a.currency, AccountBalance.as_of < verified.as_of,
            AccountBalance.verification_status.in_(("provider_reported", "bank_page_observed")),
            AccountBalance.source.in_(("provider", "browser")), AccountBalance.is_demo.is_(False))
            .order_by(AccountBalance.as_of.desc()).limit(1))
    out["verified_balance_change"] = {"amount": S.money(verified.amount - previous.amount),
        "currency": a.currency, "previous_as_of": previous.as_of, "as_of": verified.as_of} if previous else None
    out["stats"] = {
        "transactions": db.scalar(select(func.count(Transaction.id)).where(Transaction.account_id == a.id)) or 0,
        "statements": db.scalar(select(func.count(Statement.id)).where(Statement.account_id == a.id,
                                                                       Statement.deleted_at.is_(None))) or 0,
        "unreconciled": db.scalar(select(func.count(Transaction.id)).where(
            Transaction.account_id == a.id, Transaction.reconciliation_status.in_(("unreconciled", "exception",
                                                                                    "suggested")))) or 0,
    }
    since = (datetime.now(UTC) - timedelta(days=30)).date()
    cr, dr, cnt = db.execute(select(func.coalesce(func.sum(Transaction.credit), 0),
                                    func.coalesce(func.sum(Transaction.debit), 0), func.count(Transaction.id))
                             .where(Transaction.account_id == a.id, Transaction.tenant_id == p.tenant_id,
                                    Transaction.booking_date >= since, Transaction.currency == a.currency)).one()
    out["stats"]["cash_flow_30d"] = {"credits": S.money(cr), "debits": S.money(dr), "net": S.money(cr - dr),
                                     "count": cnt, "currency": a.currency}
    jobs = db.scalars(select(AutomationJob).where(AutomationJob.account_id == a.id)
                      .order_by(AutomationJob.created_at.desc()).limit(10)).all()
    out["recent_jobs"] = [S.job(j) for j in jobs]
    return out


@router.patch("/accounts/{account_id}")
def update_account(account_id: uuid.UUID, body: AccountUpdate, db: DB, p: Principal = require("accounts:write")
                   ) -> dict:
    a = banking.update_account(db, p, account_id, body)
    return _full(db, p, a)


@router.delete("/accounts/{account_id}", status_code=204, response_class=Response, response_model=None)
def delete_account(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:write")) -> None:
    banking.delete_account(db, p, account_id)


@router.post("/accounts/{account_id}/automation")
def toggle_account_automation(account_id: uuid.UUID, body: ToggleRequest, db: DB,
                              p: Principal = require("automation:manage")) -> dict:
    return _full(db, p, set_account_automation(db, p.tenant_id, p.user_id, account_id, body.enabled))


@router.post("/accounts/{account_id}/automation/action", summary="Enable, pause, resume or disable automation")
def account_automation_action(account_id: uuid.UUID, body: AccountAutomationAction, db: DB,
                              p: Principal = require("automation:manage")) -> dict:
    return _full(db, p, automation_svc.account_action(db, p.tenant_id, p.user_id, account_id, body.action))


@router.post("/accounts/{account_id}/sync", status_code=202, summary="Run sync now for one account")
def account_sync_now(account_id: uuid.UUID, db: DB, p: Principal = require("automation:manage")) -> dict:
    return automation_svc.sync_account_now(db, p.tenant_id, p.user_id, account_id)


@router.get("/accounts/{account_id}/sync-history")
def sync_history(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read"),
                 page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100)) -> dict:
    a = banking.get_account(db, p.tenant_id, account_id)
    q = select(AutomationJob).where(AutomationJob.tenant_id == p.tenant_id, AutomationJob.account_id == a.id)
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    rows = db.scalars(q.order_by(AutomationJob.created_at.desc()).offset((page - 1) * page_size)
                      .limit(page_size)).all()
    return S.page([S.job(j, a.nickname) for j in rows], total, page, page_size)


# ---- connection methods & authorisation -------------------------------------------
@router.get("/banks/connection-methods", summary="Genuinely available connection methods for a bank")
def connection_methods(db: DB, p: Principal = require("accounts:read"), country: str = Query(..., min_length=2,
                                                                                               max_length=2),
                       institution_id: uuid.UUID | None = None,
                       bank_name: str | None = Query(None, max_length=200)) -> list[dict]:
    inst = banking.visible_institution(db, p.tenant_id, institution_id) if institution_id else None
    return methods_for(db, country_code=country.upper(), institution=inst, bank_name=bank_name, tenant_id=p.tenant_id)


@router.get("/accounts/{account_id}/connection-methods")
def account_connection_methods(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read")) -> dict:
    a = banking.get_account(db, p.tenant_id, account_id)
    consent = None
    if a.connection is not None:
        c = db.scalar(select(AccountConsent).where(AccountConsent.connection_id == a.connection.id)
                      .order_by(AccountConsent.created_at.desc()).limit(1))
        if c is not None:
            consent = {"status": c.status, "granted_at": c.granted_at, "expires_at": c.expires_at,
                       "authorisation_url": c.authorisation_url if c.status == "pending" else None,
                       "created_at": c.created_at}
    return {"current_provider": a.connection.provider.code if a.connection else None,
            "consent": consent,
            "methods": methods_for(db, country_code=a.country_code, institution=a.institution, tenant_id=p.tenant_id)}


@router.post("/accounts/{account_id}/connection-method", summary="Change how an existing account connects")
def change_connection_method(account_id: uuid.UUID, body: ConnectionMethodChange, db: DB,
                             p: Principal = require("connections:manage")) -> dict:
    a = conn_svc.switch_method(db, p, account_id, body.provider_code)
    db.flush()
    return _full(db, p, a)


@router.post("/accounts/{account_id}/authorize", summary="Start the provider-hosted authorisation")
def start_authorization(account_id: uuid.UUID, body: AuthorizationStart, db: DB,
                        p: Principal = require("connections:manage")) -> dict:
    return conn_svc.start_authorization(db, p, account_id, mobile=body.mobile, redirect_url=body.redirect_url)


@router.post("/accounts/{account_id}/authorize/verify", summary="Check the real authorisation status with the provider")
def verify_authorization(account_id: uuid.UUID, db: DB, p: Principal = require("connections:manage")) -> dict:
    a = conn_svc.verify_authorization(db, p, account_id)
    db.flush()
    return _full(db, p, a)


# ---- connections -----------------------------------------------------------
@router.get("/connections")
def list_connections(db: DB, p: Principal = require("accounts:read")) -> list[dict]:
    cs = db.scalars(select(BankConnection).where(BankConnection.tenant_id == p.tenant_id,
                                                 BankConnection.deleted_at.is_(None))
                    .order_by(BankConnection.created_at)).all()
    return [S.connection(c) for c in cs]


@router.post("/connections/{connection_id}/check")
def check_connection(connection_id: uuid.UUID, db: DB, p: Principal = require("connections:manage")) -> dict:
    return S.connection(banking.check(db, p, connection_id))


@router.post("/connections/{connection_id}/disconnect")
def disconnect(connection_id: uuid.UUID, db: DB, p: Principal = require("connections:manage")) -> dict:
    return S.connection(banking.disconnect(db, p, connection_id))


@router.post("/connections/{connection_id}/reconnect")
def reconnect(connection_id: uuid.UUID, db: DB, p: Principal = require("connections:manage")) -> dict:
    return S.connection(banking.reconnect(db, p, connection_id))


@router.post("/connections/{connection_id}/demo-scenario", summary="Demo only: simulate provider behaviour")
def demo_scenario(connection_id: uuid.UUID, body: DemoScenarioRequest, db: DB,
                  p: Principal = require("connections:manage")) -> dict:
    return S.connection(banking.set_demo_scenario(db, p, connection_id, body.scenario))


@router.post("/connections/{connection_id}/plaid/link-token")
def plaid_link_token(connection_id: uuid.UUID, db: DB, p: Principal = require("connections:manage")) -> dict:
    c = banking.get_connection(db, p.tenant_id, connection_id)
    if c.provider.code != "plaid":
        raise ValidationFailed("Not a Plaid connection")
    try:
        token = get_adapter("plaid").create_link_token(str(p.user_id), [c.institution.country_code])  # type: ignore
    except ProviderError as exc:
        raise ValidationFailed(str(exc), code=exc.code) from exc
    return {"link_token": token}


@router.post("/connections/{connection_id}/plaid/exchange")
def plaid_exchange(connection_id: uuid.UUID, body: PlaidExchangeRequest, db: DB,
                   p: Principal = require("connections:manage")) -> dict:
    c = banking.get_connection(db, p.tenant_id, connection_id)
    if c.provider.code != "plaid":
        raise ValidationFailed("Not a Plaid connection")
    try:
        tokens = get_adapter("plaid").exchange_public_token(body.public_token)  # type: ignore[attr-defined]
    except ProviderError as exc:
        raise ValidationFailed(str(exc), code=exc.code) from exc
    banking.store_credentials(db, p, c, {"access_token": tokens["access_token"]}, external_reference=tokens["item_id"])
    c.status = "active"
    if body.account_external_id:
        for a in db.scalars(select(BankAccount).where(BankAccount.connection_id == c.id)):
            a.external_account_id = body.account_external_id
    db.add(AccountConsent(tenant_id=p.tenant_id, connection_id=c.id, consent_reference=tokens["item_id"],
                          scopes=["balances", "transactions"], status="granted", granted_at=datetime.now(UTC)))
    return S.connection(c)


@router.post("/connections/{connection_id}/gocardless/requisition")
def gocardless_requisition(connection_id: uuid.UUID, body: GoCardlessRequisitionRequest, db: DB,
                           p: Principal = require("connections:manage")) -> dict:
    c = banking.get_connection(db, p.tenant_id, connection_id)
    if c.provider.code != "gocardless_bad":
        raise ValidationFailed("Not a GoCardless connection")
    try:
        req = get_adapter("gocardless_bad").create_requisition(  # type: ignore[attr-defined]
            c.institution.external_id, body.redirect_url, str(c.id))
    except ProviderError as exc:
        raise ValidationFailed(str(exc), code=exc.code) from exc
    c.external_reference, c.status = req["requisition_id"], "pending"
    db.add(AccountConsent(tenant_id=p.tenant_id, connection_id=c.id, consent_reference=req["requisition_id"],
                          scopes=["balances", "details", "transactions"], status="pending",
                          authorisation_url=req["link"], expires_at=datetime.now(UTC) + timedelta(days=90)))
    audit(db, action="connection.consent_requested", tenant_id=p.tenant_id, actor_user_id=p.user_id,
          entity_type="bank_connection", entity_id=c.id)
    return {"authorisation_url": req["link"], "connection": S.connection(c)}


# ---- balances ----------------------------------------------------------------
@router.get("/balances")
def balances(db: DB, p: Principal = require("accounts:read"), include_demo: bool = True, archived: bool = False) -> list[dict]:
    accs = {a.id: a for a in db.scalars(select(BankAccount).where(BankAccount.tenant_id == p.tenant_id,
                                                                  BankAccount.deleted_at.is_(None), BankAccount.is_demo.is_(False) if not include_demo else True))}
    from app.services.list_archive import scope
    visible=set(db.scalars(scope(select(BankAccount.id).where(BankAccount.tenant_id==p.tenant_id),BankAccount,"balances",p.tenant_id,archived)).all())
    accs={aid:a for aid,a in accs.items() if aid in visible}
    rows = latest_balances(db, p.tenant_id, list(accs)) if accs else []
    out: dict[uuid.UUID, dict] = {aid: {"account_id": str(aid), "account_name": a.nickname, "currency": a.currency,
                                        "institution": a.institution.name, "is_demo": a.is_demo, "balances": {}}
                                  for aid, a in accs.items()}
    for b in rows:
        out[b.account_id]["balances"][b.balance_type] = S.balance(b)
    from app.balances.service import alert_balance
    for aid,a in accs.items():
        selected=alert_balance(db,a)
        out[aid]["monitoring"]={"target":S.money(a.low_balance_threshold),
            "selected_balance_id":str(selected.id) if selected else None,
            "below_target":selected.amount<a.low_balance_threshold if selected and a.low_balance_threshold is not None else None}
    return list(out.values())


@router.get("/balances/{account_id}/history")
def balance_history(account_id: uuid.UUID, db: DB, p: Principal = require("accounts:read"),
                    balance_type: str | None = None, days: int = Query(90, ge=1, le=730)) -> list[dict]:
    banking.get_account(db, p.tenant_id, account_id)
    q = select(AccountBalance).where(AccountBalance.account_id == account_id, AccountBalance.tenant_id == p.tenant_id,
                                     AccountBalance.as_of >= datetime.now(UTC) - timedelta(days=days))
    if balance_type:
        q = q.where(AccountBalance.balance_type == balance_type)
    return [S.balance(b) for b in db.scalars(q.order_by(AccountBalance.as_of.desc()).limit(2000))]


@router.get("/balances/exchange-rates")
def list_rates(db: DB, p: Principal = require("accounts:read")) -> list[dict]:
    rs = db.scalars(select(ExchangeRate).where(ExchangeRate.tenant_id == p.tenant_id)
                    .order_by(ExchangeRate.rate_date.desc(), ExchangeRate.base_currency).limit(500)).all()
    return [{"id": str(r.id), "base_currency": r.base_currency, "quote_currency": r.quote_currency,
             "rate": str(r.rate), "rate_date": r.rate_date, "source": r.source} for r in rs]


@router.post("/balances/exchange-rates", status_code=201)
def add_rate(body: ExchangeRateCreate, db: DB, p: Principal = require("settings:manage")) -> dict:
    if body.base_currency == body.quote_currency:
        raise ValidationFailed("Base and quote currencies must differ")
    r = ExchangeRate(tenant_id=p.tenant_id, **body.model_dump())
    db.add(r)
    db.flush()
    audit(db, action="fx.rate.create", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_type="exchange_rate",
          entity_id=r.id, after=body.model_dump(mode="json"))
    return {"id": str(r.id)}
