"""Filtered, currency-separated financial facts. No imputed balances or exchange rates."""
import uuid
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import String, cast, func, or_, select

from app.api.deps import DB, Principal, require
from app.core.errors import ValidationFailed
from app.models import AccountBalance, AutomationJob, BankAccount, Statement, Transaction, TransactionCategory

router = APIRouter(prefix="/financial-workbench", tags=["financial analysis"])
VERIFIED = ("provider_reported", "statement_derived", "bank_page_observed")


def facts(db, tenant_id, *, date_from=None, date_to=None, country=None, bank_id=None, account_id=None, currency=None, direction=None, account_ids=None):
    end = date_to or datetime.now(UTC).date()
    start = date_from or end-timedelta(days=89)
    if end < start:
        raise ValidationFailed("End date must not be before start date")
    q = select(BankAccount).where(BankAccount.tenant_id == tenant_id, BankAccount.deleted_at.is_(None), BankAccount.is_demo.is_(False))
    if country:
        q = q.where(BankAccount.country_code == country)
    if bank_id:
        q = q.where(BankAccount.institution_id == bank_id)
    if account_id:
        q = q.where(BankAccount.id == account_id)
    if account_ids:
        q = q.where(BankAccount.id.in_(account_ids))
    if currency:
        q = q.where(BankAccount.currency == currency)
    accounts = list(db.scalars(q.order_by(BankAccount.nickname)))
    ids = [a.id for a in accounts]
    names = {a.id: a.nickname for a in accounts}
    cutoff = datetime.combine(end+timedelta(days=1), time.min, UTC)
    validated_statements = select(cast(Statement.id, String)).where(Statement.tenant_id == tenant_id,
        Statement.processing_status.in_(("processed", "processed_with_warnings")), Statement.arithmetic_valid.is_(True))
    reliable_source = or_(AccountBalance.source != "statement", AccountBalance.source_ref.in_(validated_statements))
    snapshots = list(db.scalars(select(AccountBalance).join(BankAccount, BankAccount.id == AccountBalance.account_id).where(AccountBalance.currency == BankAccount.currency,
        AccountBalance.tenant_id == tenant_id, AccountBalance.account_id.in_(ids),
        AccountBalance.as_of < cutoff, reliable_source, AccountBalance.verification_status.in_(VERIFIED), AccountBalance.balance_type != "statement_opening")
        .distinct(AccountBalance.account_id).order_by(AccountBalance.account_id, AccountBalance.as_of.desc(), AccountBalance.captured_at.desc())))
    by_account = {b.account_id: b for b in snapshots}
    currency_balances = defaultdict(lambda: Decimal(0))
    account_rows = []
    for a in accounts:
        b = by_account.get(a.id)
        if b and b.currency == a.currency:
            currency_balances[b.currency] += b.amount
        account_rows.append({"id": str(a.id), "bank_id": str(a.institution_id), "bank": a.institution.name, "name": a.nickname,
            "country": a.country_code, "currency": a.currency, "balance": str(b.amount) if b else None,
            "balance_type": b.balance_type if b else None, "balance_source": b.source if b else None,
            "source_ref": b.source_ref if b else None, "balance_date": b.as_of if b else None,
            "last_sync": a.last_successful_sync_at, "connection_status": a.connection.status if a.connection else "disconnected"})
    tx = select(Transaction).where(Transaction.tenant_id == tenant_id, Transaction.account_id.in_(ids),
        Transaction.booking_date >= start, Transaction.booking_date <= end)
    approved_ids = select(Statement.id).where(Statement.tenant_id == tenant_id, Statement.arithmetic_valid.is_(True),
        Statement.processing_status.in_(("processed", "processed_with_warnings")))
    tx = tx.where(or_(Transaction.source == "provider", Transaction.statement_id.in_(approved_ids)))
    if currency:
        tx = tx.where(Transaction.currency == currency)
    if direction == "debit":
        tx = tx.where(Transaction.amount < 0)
    if direction == "credit":
        tx = tx.where(Transaction.amount > 0)
    sub = tx.subquery()
    aggregates = db.execute(select(sub.c.currency, func.count(), func.sum(sub.c.credit), func.sum(sub.c.debit),
        func.avg(func.abs(sub.c.amount)), func.count().filter(sub.c.duplicate_suspect.is_(True)),
        func.count().filter(sub.c.reconciliation_status.in_(("matched", "manual")))).group_by(sub.c.currency)).all()
    metrics = [{"currency": c, "transactions": n, "credits": str(cr or 0), "debits": str(dr or 0), "net": str((cr or 0)-(dr or 0)),
        "average": str(avg or 0), "duplicates": dup, "reconciliation_rate": round(matched/n*100, 2) if n else None} for c,n,cr,dr,avg,dup,matched in aggregates]
    month_bucket = func.date_trunc("month", sub.c.booking_date)
    monthly = [{"month": str(month)[:7], "currency": c, "credits": str(cr), "debits": str(dr)} for month,c,cr,dr in db.execute(
        select(month_bucket, sub.c.currency, func.sum(sub.c.credit), func.sum(sub.c.debit))
        .group_by(month_bucket, sub.c.currency).order_by(month_bucket))]
    daily = [{"date": str(d), "currency": c, "credits": str(cr), "debits": str(dr), "net": str(cr-dr)} for d,c,cr,dr in db.execute(
        select(sub.c.booking_date, sub.c.currency, func.sum(sub.c.credit), func.sum(sub.c.debit)).group_by(sub.c.booking_date, sub.c.currency).order_by(sub.c.booking_date))]
    categories = [{"category": label or "Uncategorised", "currency": c, "debits": str(dr)} for label,c,dr in db.execute(
        select(TransactionCategory.name, sub.c.currency, func.sum(sub.c.debit)).select_from(sub.outerjoin(TransactionCategory, TransactionCategory.id == sub.c.category_id))
        .group_by(TransactionCategory.name, sub.c.currency))]
    movements = [{"account_id": str(aid), "account": names[aid], "currency": c, "credits": str(cr), "debits": str(dr)} for aid,c,cr,dr in db.execute(
        select(sub.c.account_id, sub.c.currency, func.sum(sub.c.credit), func.sum(sub.c.debit)).group_by(sub.c.account_id, sub.c.currency))]
    hist_query = select(AccountBalance).join(BankAccount, BankAccount.id == AccountBalance.account_id).where(AccountBalance.currency == BankAccount.currency,
        AccountBalance.tenant_id == tenant_id, AccountBalance.account_id.in_(ids),
        AccountBalance.as_of >= datetime.combine(start, time.min, UTC), AccountBalance.as_of < cutoff,
        reliable_source, AccountBalance.verification_status.in_(VERIFIED), AccountBalance.balance_type != "statement_opening")
    history = list(db.scalars(hist_query.order_by(AccountBalance.as_of, AccountBalance.id).limit(20001)))
    missing = db.scalar(select(func.count()).select_from(Statement).where(Statement.tenant_id == tenant_id, Statement.account_id.in_(ids),
        Statement.deleted_at.is_(None), Statement.processing_status.in_(("needs_review", "failed", "needs_ocr", "pending")))) or 0
    jobs = dict(db.execute(select(AutomationJob.status, func.count()).where(AutomationJob.tenant_id == tenant_id,
        AutomationJob.job_type.in_(("collect_account", "open_bank_login")),
        AutomationJob.account_id.in_(ids), AutomationJob.created_at >= datetime.combine(start, time.min, UTC), AutomationJob.created_at < cutoff)
        .group_by(AutomationJob.status)).all())
    insights = []
    for m in metrics:
        insights.append({"id": f"flow:{m['currency']}", "text": f"{m['currency']}: {m['credits']} credits and {m['debits']} debits across {m['transactions']} recorded transactions.", "source": "recorded transactions"})
        grouped = [r for r in movements if r["currency"] == m["currency"]]
        if grouped:
            largest = max(grouped, key=lambda r: Decimal(r['debits']))
            insights.append({"id": f"debits:{m['currency']}", "text": f"Highest recorded debit activity in {m['currency']}: {largest['account']} ({largest['debits']}).", "source": f"account:{largest['account_id']}"})
        months = [v for v in monthly if v["currency"] == m["currency"]]
        if months:
            highest = max(months, key=lambda v: Decimal(v['credits']))
            insights.append({"id": f"month:{m['currency']}", "text": f"Highest recorded monthly credits within this date range: {highest['month']} ({m['currency']} {highest['credits']}).", "source": "monthly transaction aggregates"})
        if m['duplicates']:
            insights.append({"id": f"duplicates:{m['currency']}", "text": f"{m['duplicates']} possible duplicate transactions in {m['currency']} require review. Repeated transactions are retained.", "source": "transaction duplicate flags"})
    if len(history) <= 20000:
        grouped_history = defaultdict(list)
        for balance in history:
            grouped_history[(balance.account_id, balance.balance_type, balance.currency)].append(balance)
        for (aid, kind, ccy), saved in grouped_history.items():
            if len(saved) > 1 and saved[-1].amount < saved[0].amount:
                difference = saved[-1].amount-saved[0].amount
                insights.append({"id": f"decrease:{aid}:{kind}", "text": f"{names[aid]}: recorded {kind.replace('_',' ')} decreased by {ccy} {abs(difference)} between {saved[0].as_of.date()} and {saved[-1].as_of.date()}.", "source": f"balance snapshots:{saved[0].id},{saved[-1].id}"})
    return {"date_from": start, "date_to": end, "balance_totals": {c: str(v) for c,v in currency_balances.items()}, "accounts": account_rows,
        "metrics": metrics, "monthly": monthly, "daily": daily, "categories": categories, "account_movements": movements, "jobs": jobs,
        "attention": {"missing_verified_balance": len(accounts)-len(snapshots), "statements_requiring_review": missing,
            "authentication_required": sum(a['connection_status'] in ('requires_auth','consent_expired') for a in account_rows)},
        "history": [{"id": str(b.id), "account_id": str(b.account_id), "account": names[b.account_id], "currency": b.currency,
            "amount": str(b.amount), "at": b.as_of, "balance_type": b.balance_type, "source": b.source} for b in history[:20000]],
        "history_truncated": len(history)>20000, "insights": insights, "insight_method": "Database calculations; no external AI processing"}


@router.get("")
def workbench(db: DB, p: Principal = require("dashboard:read"), date_from: date | None = None, date_to: date | None = None,
              country: str | None = Query(None, pattern="^[A-Z]{2}$"), bank_id: uuid.UUID | None = None,
              account_id: uuid.UUID | None = None, currency: str | None = Query(None, pattern="^[A-Z]{3}$"),
              direction: str | None = Query(None, pattern="^(credit|debit)$"), account_ids: str | None = None):
    try:
        ids = [uuid.UUID(v) for v in account_ids.split(',')] if account_ids else None
    except ValueError:
        raise ValidationFailed("Invalid account selection") from None
    return facts(db, p.tenant_id, date_from=date_from, date_to=date_to, country=country, bank_id=bank_id,
        account_id=account_id, currency=currency, direction=direction, account_ids=ids)


class InsightRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    consent: bool
    provider: str = Field(max_length=40)
    model: str = Field(max_length=120)
    date_from: date | None = None
    date_to: date | None = None
    country: str | None = Field(None, pattern="^[A-Z]{2}$")
    bank_id: uuid.UUID | None = None
    account_id: uuid.UUID | None = None
    currency: str | None = Field(None, pattern="^[A-Z]{3}$")
    direction: str | None = Field(None, pattern="^(credit|debit)$")
    account_ids: str | None = Field(None, max_length=10000)


@router.post("/ai-insights")
def ai_insights(body: InsightRequest, db: DB, p: Principal = require("dashboard:read", "statements:write")):
    from app.services.intelligence import config, external_analysis
    from app.audit.service import record
    cfg = config(db, p.tenant_id)
    if not body.consent or not cfg.get("external_processing_enabled") or not cfg.get("api_key"):
        raise ValidationFailed("Enable an AI provider in Statement Intelligence and explicitly authorise this request first")
    if (body.provider, body.model) != (cfg["provider"], cfg["model"]):
        raise ValidationFailed("The AI provider changed. Reload and confirm the selected provider/model")
    try:
        ids = [uuid.UUID(v) for v in body.account_ids.split(',')] if body.account_ids else None
    except ValueError:
        raise ValidationFailed("Invalid account selection") from None
    values = body.model_dump(exclude={"consent", "provider", "model", "account_ids"})
    result = facts(db, p.tenant_id, **values, account_ids=ids)
    candidates = result["insights"]
    selected = external_analysis(cfg, [], facts=candidates)["selected_ids"] if candidates else []
    lookup = {item["id"]: item for item in candidates}
    record(db, action="analytics.ai.prioritise", tenant_id=p.tenant_id, actor_user_id=p.user_id,
        meta={"provider": body.provider, "model": body.model, "consent": True, "date_from": result['date_from'], "date_to": result['date_to'], "evidence_ids": selected})
    return {"date_from": result['date_from'], "date_to": result['date_to'], "insights": [lookup[key] for key in selected],
        "method": "AI-prioritised database facts. Financial claims are rendered only from validated stored facts."}
