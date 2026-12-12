from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache

from sqlalchemy import Engine, String, create_engine, event, or_, select
from sqlalchemy.orm import Session, sessionmaker, with_loader_criteria

from app.core.config import get_settings


@event.listens_for(Session, "do_orm_execute")
def hide_disabled_demo_data(state):
    """Keep retained demo history out of a real-data installation, including aggregate queries."""
    if not state.is_select or get_settings().demo_allowed:
        return
    from app.database.base import Base
    from app.models.banking import BankAccount, ExchangeRate
    from app.models.automation import AutomationJob
    from app.models.system import Report, Notification
    statement = state.statement
    for mapper in Base.registry.mappers:
        cls = mapper.class_
        if hasattr(cls, "is_demo"):
            statement = statement.options(with_loader_criteria(cls, cls.is_demo.is_(False), include_aliases=True))
    statement = statement.options(with_loader_criteria(Report, Report.contains_demo_data.is_(False), include_aliases=True))
    statement = statement.options(with_loader_criteria(ExchangeRate, ~ExchangeRate.source.ilike("demo%"), include_aliases=True))
    accounts = BankAccount.__table__
    reports = Report.__table__
    jobs = AutomationJob.__table__
    real_accounts = select(accounts.c.id).where(accounts.c.is_demo.is_(False))
    demo_accounts = select(accounts.c.id).where(accounts.c.is_demo.is_(True))
    demo_reports = select(reports.c.id).where(reports.c.contains_demo_data.is_(True))
    demo_report_strings = select(reports.c.id.cast(String)).where(reports.c.contains_demo_data.is_(True))
    demo_jobs = select(jobs.c.id).where(or_(jobs.c.account_id.in_(demo_accounts), jobs.c.result["report_id"].astext.in_(demo_report_strings)))
    statement = statement.options(with_loader_criteria(AutomationJob,
        or_(AutomationJob.account_id.is_(None), AutomationJob.account_id.in_(real_accounts)) &
        or_(AutomationJob.result["report_id"].astext.is_(None), AutomationJob.result["report_id"].astext.not_in(demo_report_strings)), include_aliases=True))
    statement = statement.options(with_loader_criteria(Notification,
        ~(Notification.entity_type == "bank_account").is_(True) | Notification.entity_id.not_in(demo_accounts), include_aliases=True))
    statement = statement.options(with_loader_criteria(Notification,
        ~(Notification.entity_type == "report").is_(True) | Notification.entity_id.not_in(demo_reports), include_aliases=True))
    statement = statement.options(with_loader_criteria(Notification,
        ~(Notification.entity_type == "automation_job").is_(True) | Notification.entity_id.not_in(demo_jobs), include_aliases=True))
    state.statement = statement


@event.listens_for(Session, "do_orm_execute")
def restrict_account_access(state):
    """Apply account grants to ORM reads and writes, including aggregates and downloads."""
    allowed = state.session.info.get("account_access")
    if allowed is None:
        return
    from app.database.base import Base
    from app.models.banking import BankAccount, BankConnection
    from app.models.system import Report, Notification
    statement = state.statement
    for mapper in Base.registry.mappers:
        cls = mapper.class_
        if hasattr(cls, "account_id"):
            statement = statement.options(with_loader_criteria(cls, cls.account_id.in_(allowed), include_aliases=True))
    statement = statement.options(with_loader_criteria(BankAccount, BankAccount.id.in_(allowed), include_aliases=True))
    from app.models.expenses import ExpenseBudget
    expense_budgets = select(ExpenseBudget.id).where(ExpenseBudget.created_by == state.session.info["access_user_id"],
        ExpenseBudget.account_ids.contained_by(sorted(str(a) for a in allowed)))
    statement = statement.options(with_loader_criteria(Notification,
        ((Notification.entity_type == "bank_account") & Notification.entity_id.in_(allowed)) |
        ((Notification.entity_type == "expense_budget") & Notification.entity_id.in_(expense_budgets)), include_aliases=True))
    connections = select(BankAccount.connection_id).where(BankAccount.id.in_(allowed))
    statement = statement.options(with_loader_criteria(BankConnection, BankConnection.id.in_(connections), include_aliases=True))
    statement = statement.options(with_loader_criteria(Report,
        (Report.generated_by == state.session.info["access_user_id"]) &
        (Report.parameters["access_account_ids"] == sorted(str(a) for a in allowed)), include_aliases=True))
    state.statement = statement


@lru_cache
def get_engine() -> Engine:
    s = get_settings()
    return create_engine(s.database_url, echo=s.database_echo, pool_pre_ping=True, pool_size=10, max_overflow=10,
                         future=True)


@lru_cache
def get_sessionmaker() -> sessionmaker[Session]:
    return sessionmaker(bind=get_engine(), expire_on_commit=False, autoflush=False)


def get_db() -> Iterator[Session]:
    db = get_sessionmaker()()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    db = get_sessionmaker()()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
