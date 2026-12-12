"""Expense overlays and sharing. Original bank transactions remain immutable."""
import uuid
from datetime import date, datetime
from decimal import Decimal
from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column
from app.database.base import Base, TenantScoped, Timestamps, UUIDPk

class ExpenseAssignment(UUIDPk,TenantScoped,Timestamps,Base):
    __tablename__='expense_assignments'
    __table_args__=(UniqueConstraint('transaction_id'),Index('ix_expense_assignments_tenant_account','tenant_id','account_id'))
    transaction_id:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True),ForeignKey('transactions.id'),nullable=False)
    account_id:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True),ForeignKey('bank_accounts.id'),nullable=False)
    category_id:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('transaction_categories.id'))
    internal_transfer:Mapped[bool|None]=mapped_column(Boolean)
    refund_of_id:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('transactions.id'))
    duplicate_of_id:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('transactions.id'))
    recurring:Mapped[bool]=mapped_column(Boolean,default=False)
    subscription:Mapped[bool]=mapped_column(Boolean,default=False)
    suggestion:Mapped[dict]=mapped_column(JSONB,default=dict)
    reviewed_by:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('users.id'))
    review_note:Mapped[str|None]=mapped_column(String(1000))

class ExpenseBudget(UUIDPk,TenantScoped,Timestamps,Base):
    __tablename__='expense_budgets'
    __table_args__=(Index('ix_expense_budgets_tenant_active','tenant_id','active'),)
    name:Mapped[str]=mapped_column(String(120))
    currency:Mapped[str]=mapped_column(String(3))
    amount:Mapped[Decimal]=mapped_column(Numeric(20,4))
    category_id:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('transaction_categories.id'))
    account_ids:Mapped[list]=mapped_column(JSONB,default=list)
    thresholds:Mapped[list]=mapped_column(JSONB,default=lambda:[50,75,90,100])
    recipients:Mapped[list]=mapped_column(JSONB,default=list)
    email_enabled:Mapped[bool]=mapped_column(Boolean,default=False)
    include_internal:Mapped[bool]=mapped_column(Boolean,default=False)
    net_refunds:Mapped[bool]=mapped_column(Boolean,default=False)
    active:Mapped[bool]=mapped_column(Boolean,default=True)
    revision:Mapped[int]=mapped_column(Integer,default=1)
    created_by:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True),ForeignKey('users.id'))

class ExpenseBudgetAlert(UUIDPk,TenantScoped,Timestamps,Base):
    __tablename__='expense_budget_alerts'
    __table_args__=(UniqueConstraint('budget_id','month','threshold','revision',name='uq_expense_budget_threshold'),)
    budget_id:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True),ForeignKey('expense_budgets.id'))
    month:Mapped[date]=mapped_column(Date)
    threshold:Mapped[int]=mapped_column(Integer)
    revision:Mapped[int]=mapped_column(Integer)
    amount:Mapped[Decimal]=mapped_column(Numeric(20,4))
    currency:Mapped[str]=mapped_column(String(3))
    job_id:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('automation_jobs.id'))

class ExpenseReportShare(UUIDPk,TenantScoped,Timestamps,Base):
    __tablename__='expense_report_shares'
    __table_args__=(UniqueConstraint('token_hash'),UniqueConstraint('tenant_id','request_id'),Index('ix_expense_shares_tenant_report','tenant_id','report_id'))
    report_id:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True),ForeignKey('reports.id'))
    kind:Mapped[str]=mapped_column(String(10))
    token_hash:Mapped[str|None]=mapped_column(String(64))
    recipients:Mapped[list]=mapped_column(JSONB,default=list)
    message:Mapped[str]=mapped_column(Text,default='')
    expires_at:Mapped[datetime|None]=mapped_column(DateTime(timezone=True))
    revoked_at:Mapped[datetime|None]=mapped_column(DateTime(timezone=True))
    created_by:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True),ForeignKey('users.id'))
    request_id:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True))
    job_id:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('automation_jobs.id'))
    status:Mapped[str]=mapped_column(String(30),default='ready')

class ExpenseShareAccess(UUIDPk,TenantScoped,Timestamps,Base):
    __tablename__='expense_share_access'
    __table_args__=(Index('ix_expense_share_access_share','share_id','created_at'),)
    share_id:Mapped[uuid.UUID]=mapped_column(UUID(as_uuid=True),ForeignKey('expense_report_shares.id'))
    user_id:Mapped[uuid.UUID|None]=mapped_column(UUID(as_uuid=True),ForeignKey('users.id'))  # null for anonymous link opens
    outcome:Mapped[str]=mapped_column(String(20))
    event:Mapped[str]=mapped_column(String(20),default='open')  # preview | download | open
    ip:Mapped[str|None]=mapped_column(String(45))
