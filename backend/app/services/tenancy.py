"""Central tenant access and capacity checks, shared by HTTP and background work."""
from datetime import UTC, datetime
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core.errors import Forbidden
from app.models import BankAccount, Organization, PlatformSetting, SaasPlan, StatementFile, TenantSubscription, User


def platform_config(db):
    row = db.get(PlatformSetting, "general")
    return {"brand_name": "Meridian", "support_email": "", "registration_enabled": get_settings().registration_enabled,
            "default_plan_id": None, **(row.value if row else {})}


def subscription(db, tenant_id):
    return db.scalar(select(TenantSubscription).where(TenantSubscription.tenant_id == tenant_id))


def attach_subscription(db, tenant_id):
    if subscription(db, tenant_id):
        return
    config = platform_config(db)
    import uuid
    plan = db.get(SaasPlan, uuid.UUID(config["default_plan_id"])) if config.get("default_plan_id") else None
    if plan is None or not plan.is_active:
        plan = db.scalar(select(SaasPlan).where(SaasPlan.code == "free"))
    if plan is None:
        plan = SaasPlan(code="free", name="Free", price=0, currency="INR", interval="monthly", is_active=True)
        db.add(plan)
        db.flush()
    db.add(TenantSubscription(tenant_id=tenant_id, plan_id=plan.id, status="active"))


def accessible(db, tenant_id, *, business=True):
    org = db.get(Organization, tenant_id)
    if org is None or org.deleted_at is not None or org.status != "active":
        return False
    sub = subscription(db, tenant_id) if business else None
    return sub is None or (sub.status in ("active", "trialing") and
                           (sub.expires_at is None or sub.expires_at > datetime.now(UTC)))


def ensure_access(db, tenant_id, *, business=True):
    if not accessible(db, tenant_id, business=business):
        raise Forbidden("Workspace or subscription is inactive. Contact the platform administrator.", code="workspace_inactive")


def usage(db, tenant_id):
    def count(model, *conditions):
        return db.scalar(select(func.count()).select_from(model).where(model.tenant_id == tenant_id, *conditions)) or 0
    return {"banks": count(BankAccount, BankAccount.deleted_at.is_(None)),
            "users": count(User, User.deleted_at.is_(None), (User.is_active.is_(True) | (User.preferences["invited"].astext == "true"))),
            "statement_storage_bytes": db.scalar(select(func.coalesce(func.sum(StatementFile.size_bytes), 0))
                .where(StatementFile.tenant_id == tenant_id)) or 0}


def capacity(db, tenant_id, kind, addition=1):
    # Serialise capacity writers for the same workspace, including simultaneous invitations.
    db.scalar(select(Organization).where(Organization.id == tenant_id).with_for_update(key_share=True)
              .execution_options(populate_existing=True))
    ensure_access(db, tenant_id)
    sub = subscription(db, tenant_id)
    plan = db.get(SaasPlan, sub.plan_id) if sub else None
    if not plan:
        return
    limit = {"banks": plan.bank_limit, "users": plan.user_limit, "statement_storage_bytes": plan.storage_mb_limit}[kind]
    if limit is None:
        return
    if kind == "statement_storage_bytes":
        limit *= 1024 * 1024
    if usage(db, tenant_id)[kind] + addition > limit:
        raise Forbidden(f"Your plan's {kind.replace('_', ' ')} limit has been reached. Contact the platform administrator.", code="plan_limit")
