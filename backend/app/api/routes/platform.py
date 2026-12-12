"""Explicit, audited cross-tenant access for platform administrators only."""
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr
from sqlalchemy import func, select, update

from app.api import serializers as S
from app.api.deps import CurrentUser, DB, platform_admin
from app.audit.service import record as audit
from app.core.errors import Conflict, Forbidden, NotFound, ValidationFailed
from app.models import (AuditLog, AutomationJob, BankAccount, Organization, PlatformSetting, SaasPlan,
                        Statement, TenantSubscription, Transaction, User, UserSession)
from app.services import tenancy
from app.services.seed import system_role
from app.services.smtp import SMTPUpdate
from app.schemas.requests import RegisterRequest

router = APIRouter(prefix="/platform", tags=["super-admin"], dependencies=[Depends(platform_admin)])


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class TenantUpdate(Strict):
    name: str | None = Field(None, min_length=1, max_length=200)
    timezone: str | None = Field(None, max_length=64)
    reporting_currency: str | None = Field(None, pattern="^[A-Z]{3}$")
    status: Literal["active", "suspended", "archived"] | None = None
    reason: str = Field("", max_length=500)


class PlanInput(Strict):
    code: str = Field(pattern="^[a-z0-9_-]{2,50}$")
    name: str = Field(min_length=1, max_length=120)
    price: Decimal = Field(Decimal("0"), ge=0, le=999999999, decimal_places=2)
    currency: str = Field("INR", pattern="^[A-Z]{3}$")
    interval: Literal["monthly", "yearly"] = "monthly"
    bank_limit: int | None = Field(None, ge=0, le=1000000)
    user_limit: int | None = Field(None, ge=1, le=1000000)
    storage_mb_limit: int | None = Field(None, ge=1, le=1000000000)
    is_active: bool = True


class SubscriptionInput(Strict):
    plan_id: uuid.UUID
    status: Literal["active", "trialing", "past_due", "cancelled"]
    expires_at: datetime | None = None
    reason: str = Field(min_length=3, max_length=500)


class UserInput(Strict):
    role: Literal["owner", "admin", "analyst", "viewer"] | None = None
    is_active: bool | None = None
    full_name: str | None = Field(None, min_length=1, max_length=200)


class GeneralInput(Strict):
    brand_name: str = Field(min_length=1, max_length=80)
    support_email: EmailStr | None = None
    registration_enabled: bool
    default_plan_id: uuid.UUID


class NewUserInput(Strict):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    password: SecretStr = Field(min_length=12, max_length=128)
    role: Literal["owner", "admin", "analyst", "viewer"] = "viewer"


def log(db, p, action, tenant_id=None, entity_id=None, before=None, after=None):
    audit(db, action=f"platform.{action}", tenant_id=tenant_id, actor_user_id=p.user_id,
          actor_label=p.user.email, entity_type="platform", entity_id=entity_id,
          before=before, after=after, ip=p.ip, request_id=p.request_id)


def tenant(db, tenant_id, lock=False):
    q = select(Organization).where(Organization.id == tenant_id, Organization.slug != "platform-administration")
    org = db.scalar(q.with_for_update() if lock else q)
    if org is None:
        raise NotFound("Workspace not found")
    return org


def plan_json(plan):
    return {"id": str(plan.id), **{k: getattr(plan, k) for k in PlanInput.model_fields}}


def tenant_json(db, org):
    sub = tenancy.subscription(db, org.id)
    plan = db.get(SaasPlan, sub.plan_id) if sub else None
    return {"id": str(org.id), "name": org.name, "slug": org.slug, "status": org.status,
            "status_reason": org.status_reason, "created_at": org.created_at, "timezone": org.timezone,
            "reporting_currency": org.reporting_currency, "country_code": org.country_code,
            "usage": tenancy.usage(db, org.id), "subscription": {"id": str(sub.id), "status": sub.status,
            "expires_at": sub.expires_at, "plan": plan_json(plan) if plan else None} if sub else None,
            "business_access": tenancy.accessible(db, org.id)}


@router.get("/overview")
def overview(db: DB):
    def count(model, *conditions):
        return db.scalar(select(func.count()).select_from(model).where(*conditions)) or 0
    return {"tenants": count(Organization, Organization.slug != "platform-administration"), "active_tenants": count(Organization, Organization.slug != "platform-administration", Organization.status == "active", Organization.deleted_at.is_(None)),
            "users": count(User, User.is_platform_admin.is_(False), User.deleted_at.is_(None)), "banks": count(BankAccount, BankAccount.deleted_at.is_(None)),
            "statements": count(Statement, Statement.deleted_at.is_(None)),
            "jobs": dict(db.execute(select(AutomationJob.status, func.count()).group_by(AutomationJob.status)).all()),
            "payment_gateway_connected": False}


@router.get("/tenants")
def tenants(db: DB, search: str = Query("", max_length=200), status: str = "", page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100)):
    q = select(Organization).where(Organization.slug != "platform-administration")
    if search:
        q = q.where(Organization.name.icontains(search, autoescape=True) | Organization.slug.icontains(search, autoescape=True))
    if status:
        q = q.where(Organization.status == status)
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    return S.page([tenant_json(db, o) for o in db.scalars(q.order_by(Organization.created_at.desc()).offset((page-1)*page_size).limit(page_size))], total, page, page_size)


@router.post("/tenants", status_code=201)
def create_tenant(body: RegisterRequest, db: DB, p: CurrentUser):
    from app.core.security import hash_password, validate_password_strength
    from app.models import SystemSetting
    from app.services.auth import _slug
    from app.services.account_access import _issue_action, require_mail
    from app.services.seed import bootstrap_tenant
    if db.scalar(select(User.id).where(func.lower(User.email) == str(body.email).lower())):
        raise Conflict("This email already belongs to an account")
    try:
        ZoneInfo(body.timezone)
        validate_password_strength(body.password)
    except (ValueError, ZoneInfoNotFoundError) as exc:
        raise ValidationFailed(str(exc)) from exc
    require_mail(db)
    org = Organization(name=body.organisation, slug=_slug(body.organisation), timezone=body.timezone,
        reporting_currency=body.reporting_currency, country_code=body.country_code, demo_mode=False)
    db.add(org)
    db.flush()
    owner = User(tenant_id=org.id, email=str(body.email).lower(), full_name=body.full_name,
        password_hash=hash_password(body.password), role_id=system_role(db, "owner").id,
        preferences={"email_verification_required": True}, password_changed_at=datetime.now(UTC))
    db.add(owner)
    bootstrap_tenant(db, org.id)
    db.add(SystemSetting(tenant_id=org.id, key="automation_mode", value={"named_only": True}))
    db.flush()
    _issue_action(db, owner, "verify_email")
    log(db, p, "tenant.create", org.id, org.id, after={"name": org.name, "owner_email": owner.email})
    return tenant_json(db, org)


@router.get("/tenants/{tenant_id}")
def detail(tenant_id: uuid.UUID, db: DB, p: CurrentUser):
    org = tenant(db, tenant_id)
    log(db, p, "tenant.view", org.id, org.id)
    return tenant_json(db, org)


@router.patch("/tenants/{tenant_id}")
def update_tenant(tenant_id: uuid.UUID, body: TenantUpdate, db: DB, p: CurrentUser):
    org = tenant(db, tenant_id, True)
    before = {"name": org.name, "status": org.status, "timezone": org.timezone, "reporting_currency": org.reporting_currency}
    if body.timezone:
        try:
            ZoneInfo(body.timezone)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValidationFailed("Choose a valid time zone") from exc
    if body.status and body.status != org.status:
        if len(body.reason.strip()) < 3:
            raise ValidationFailed("Enter a reason for the status change")
        if body.status != "active" and db.scalar(select(User.id).where(User.tenant_id == org.id,
                User.is_platform_admin.is_(True), User.is_active.is_(True), User.deleted_at.is_(None)).limit(1)):
            raise Conflict("Move platform administrators to an active workspace before disabling this workspace")
        org.status, org.status_reason = body.status, body.reason
        org.deleted_at = datetime.now(UTC) if body.status == "archived" else None
        if body.status != "active":
            db.execute(update(UserSession).where(UserSession.tenant_id == org.id, UserSession.revoked_at.is_(None))
                       .values(revoked_at=datetime.now(UTC), revoke_reason="workspace_inactive"))
            db.execute(update(AutomationJob).where(AutomationJob.tenant_id == org.id,
                AutomationJob.status.in_(("queued", "retry_scheduled", "awaiting_user")))
                .values(cancel_requested=True, status="cancelled", finished_at=datetime.now(UTC)))
            db.execute(update(AutomationJob).where(AutomationJob.tenant_id == org.id, AutomationJob.status == "running").values(cancel_requested=True))
    for field in ("name", "timezone", "reporting_currency"):
        if getattr(body, field) is not None:
            setattr(org, field, getattr(body, field))
    db.flush()
    log(db, p, "tenant.update", org.id, org.id, before, body.model_dump(exclude_unset=True, mode="json"))
    return tenant_json(db, org)


@router.get("/tenants/{tenant_id}/data/{section}")
def data(tenant_id: uuid.UUID, section: Literal["users", "accounts", "statements", "transactions", "jobs", "audit"], db: DB, p: CurrentUser,
         page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100)):
    tenant(db, tenant_id)
    model, serialise = {"users": (User, S.user), "accounts": (BankAccount, S.account), "statements": (Statement, S.statement),
        "transactions": (Transaction, S.transaction), "jobs": (AutomationJob, S.job), "audit": (AuditLog, S.audit_log)}[section]
    q = select(model).where(model.tenant_id == tenant_id)
    if hasattr(model, "deleted_at"):
        q = q.where(model.deleted_at.is_(None))
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    order = model.ts if section == "audit" else model.created_at
    rows = [serialise(o) for o in db.scalars(q.order_by(order.desc(), model.id).offset((page-1)*page_size).limit(page_size))]
    if section == "jobs":
        # Job results can contain account-specific diagnostics. The support list shows only operational fields.
        rows = [{k: v for k, v in r.items() if k not in ("result", "requires_user_action")} for r in rows]
    log(db, p, f"tenant.{section}.view", tenant_id, tenant_id, after={"page": page})
    return S.page(rows, total, page, page_size)


@router.patch("/tenants/{tenant_id}/users/{user_id}")
def update_user(tenant_id: uuid.UUID, user_id: uuid.UUID, body: UserInput, db: DB, p: CurrentUser):
    tenant(db, tenant_id, True)
    u = db.scalar(select(User).where(User.id == user_id, User.tenant_id == tenant_id, User.deleted_at.is_(None)).with_for_update(of=User))
    if u is None:
        raise NotFound("User not found in this workspace")
    if u.is_platform_admin:
        raise Forbidden("Platform administrator accounts cannot be changed through tenant management")
    if u.role.code == "owner" and u.is_active and (body.is_active is False or (body.role and body.role != "owner")):
        owners = db.scalars(select(User).where(User.tenant_id == tenant_id, User.is_active.is_(True), User.deleted_at.is_(None))).all()
        if sum(x.role.code == "owner" for x in owners) <= 1:
            raise Conflict("Keep at least one active workspace owner")
    if body.is_active is True and not u.is_active and not (u.preferences or {}).get("invited"):
        tenancy.capacity(db, tenant_id, "users")
    before = {"role": u.role.code, "is_active": u.is_active, "full_name": u.full_name}
    if body.role:
        u.role_id = system_role(db, body.role).id
    if body.full_name:
        u.full_name = body.full_name
    if body.is_active is not None:
        u.is_active = body.is_active
    db.execute(update(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))
               .values(revoked_at=datetime.now(UTC), revoke_reason="platform_user_update"))
    db.flush()
    db.refresh(u)
    log(db, p, "user.update", tenant_id, u.id, before, body.model_dump(exclude_unset=True))
    return S.user(u)


@router.post("/tenants/{tenant_id}/users", status_code=201)
def create_user(tenant_id: uuid.UUID, body: NewUserInput, db: DB, p: CurrentUser):
    from app.core.security import hash_password, validate_password_strength
    from app.services.account_access import _issue_action, require_mail
    tenant(db, tenant_id, True)
    tenancy.capacity(db, tenant_id, "users")
    require_mail(db)
    if db.scalar(select(User.id).where(func.lower(User.email) == str(body.email).lower())):
        raise Conflict("This email already belongs to an account")
    password = body.password.get_secret_value()
    try:
        validate_password_strength(password)
    except ValueError as exc:
        raise ValidationFailed(str(exc)) from exc
    u = User(tenant_id=tenant_id, email=str(body.email).lower(), full_name=body.full_name,
        password_hash=hash_password(password), role_id=system_role(db, body.role).id,
        password_changed_at=datetime.now(UTC), preferences={"email_verification_required": True})
    db.add(u)
    db.flush()
    _issue_action(db, u, "verify_email")
    log(db, p, "user.create", tenant_id, u.id, after={"email": u.email, "role": body.role})
    return S.user(u)


@router.post("/tenants/{tenant_id}/users/{user_id}/{action}")
def user_action(tenant_id: uuid.UUID, user_id: uuid.UUID, action: Literal["logout", "reset-password", "verify-email"], db: DB, p: CurrentUser):
    tenant(db, tenant_id)
    u = db.scalar(select(User).where(User.id == user_id, User.tenant_id == tenant_id, User.deleted_at.is_(None)).with_for_update(of=User))
    if u is None:
        raise NotFound("User not found in this workspace")
    if action == "logout":
        db.execute(update(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))
            .values(revoked_at=datetime.now(UTC), revoke_reason="platform_logout"))
    else:
        from app.services.account_access import _issue_action, require_mail
        require_mail(db)
        if not u.is_active:
            raise Conflict("Activate this user before sending an account email")
        _issue_action(db, u, "reset_password" if action == "reset-password" else "verify_email")
    log(db, p, f"user.{action}", tenant_id, u.id)
    return {"status": "done" if action == "logout" else "queued"}


@router.delete("/tenants/{tenant_id}/users/{user_id}", status_code=204)
def delete_user(tenant_id: uuid.UUID, user_id: uuid.UUID, db: DB, p: CurrentUser):
    """Remove a user from a workspace. Soft delete: audit history and authored records keep their reference."""
    tenant(db, tenant_id, True)
    u = db.scalar(select(User).where(User.id == user_id, User.tenant_id == tenant_id, User.deleted_at.is_(None)).with_for_update(of=User))
    if u is None:
        raise NotFound("User not found in this workspace")
    if u.is_platform_admin:
        raise Forbidden("Platform administrators cannot be removed from the platform workspace")
    if u.role.code == "owner" and u.is_active and not db.scalar(select(func.count()).select_from(User).where(
            User.tenant_id == tenant_id, User.id != u.id, User.deleted_at.is_(None), User.is_active.is_(True),
            User.role_id == u.role_id)):
        raise Conflict("Appoint another active owner before removing the last one")
    before = {"email": u.email, "role": u.role.code, "is_active": u.is_active, "full_name": u.full_name}
    u.deleted_at = datetime.now(UTC)
    u.is_active = False
    u.preferences = {**(u.preferences or {}), "invited": False}
    db.execute(update(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))
               .values(revoked_at=datetime.now(UTC), revoke_reason="platform_user_delete"))
    db.flush()
    log(db, p, "user.delete", tenant_id, u.id, before)
    return None


@router.get("/plans")
def plans(db: DB):
    return [plan_json(x) for x in db.scalars(select(SaasPlan).order_by(SaasPlan.price, SaasPlan.name))]


@router.post("/tenants/{tenant_id}/jobs/{job_id}/cancel")
def cancel_job(tenant_id: uuid.UUID, job_id: uuid.UUID, db: DB, p: CurrentUser):
    from app.automation.service import cancel_job as cancel
    tenant(db, tenant_id)
    result = cancel(db, tenant_id, p.user_id, job_id)
    log(db, p, "job.cancel", tenant_id, job_id)
    return {"id": str(result.id), "status": result.status}


@router.post("/plans", status_code=201)
def create_plan(body: PlanInput, db: DB, p: CurrentUser):
    if db.scalar(select(SaasPlan.id).where(SaasPlan.code == body.code)):
        raise Conflict("This plan code already exists")
    obj = SaasPlan(**body.model_dump())
    db.add(obj)
    db.flush()
    log(db, p, "plan.create", entity_id=obj.id, after=body.model_dump(mode="json"))
    return plan_json(obj)


@router.put("/plans/{plan_id}")
def update_plan(plan_id: uuid.UUID, body: PlanInput, db: DB, p: CurrentUser):
    obj = db.get(SaasPlan, plan_id)
    if obj is None:
        raise NotFound("Plan not found")
    if obj.code == "free" and (body.code != "free" or not body.is_active):
        raise Conflict("Keep the fallback Free plan available")
    if db.scalar(select(SaasPlan.id).where(SaasPlan.code == body.code, SaasPlan.id != plan_id)):
        raise Conflict("This plan code already exists")
    if not body.is_active and tenancy.platform_config(db).get("default_plan_id") == str(plan_id):
        raise Conflict("Choose another signup plan before retiring this plan")
    before = plan_json(obj)
    for k, v in body.model_dump().items():
        setattr(obj, k, v)
    log(db, p, "plan.update", entity_id=obj.id, before=before, after=body.model_dump(mode="json"))
    return plan_json(obj)


@router.put("/tenants/{tenant_id}/subscription")
def assign_subscription(tenant_id: uuid.UUID, body: SubscriptionInput, db: DB, p: CurrentUser):
    tenant(db, tenant_id, True)
    plan = db.get(SaasPlan, body.plan_id)
    if plan is None or not plan.is_active:
        raise ValidationFailed("Choose an active plan")
    if body.expires_at is not None and body.expires_at.tzinfo is None:
        raise ValidationFailed("Expiry must include a time zone")
    sub = tenancy.subscription(db, tenant_id)
    before = {"plan_id": str(sub.plan_id), "status": sub.status, "expires_at": sub.expires_at} if sub else None
    if sub is None:
        sub = TenantSubscription(tenant_id=tenant_id, plan_id=plan.id)
        db.add(sub)
    sub.plan_id, sub.status, sub.expires_at = plan.id, body.status, body.expires_at
    db.flush()
    if not tenancy.accessible(db, tenant_id):
        db.execute(update(AutomationJob).where(AutomationJob.tenant_id == tenant_id,
            AutomationJob.status.in_(("running", "awaiting_user"))).values(cancel_requested=True))
    log(db, p, "subscription.update", tenant_id, sub.id, before, body.model_dump(mode="json"))
    return tenant_json(db, tenant(db, tenant_id))


@router.get("/settings")
def settings(db: DB):
    from app.core.config import get_settings
    from app.services.platform_mail import public
    s = get_settings()
    return {**tenancy.platform_config(db), "public_app_url": s.public_app_url,
            "account_email_ready": public(db)["configured"], "smtp": public(db),
            "payment_gateway_connected": False}


@router.put("/settings")
def update_settings(body: GeneralInput, db: DB, p: CurrentUser):
    plan = db.get(SaasPlan, body.default_plan_id)
    if plan is None or not plan.is_active:
        raise ValidationFailed("Choose an active default signup plan")
    row = db.get(PlatformSetting, "general")
    value = body.model_dump(mode="json")
    before = tenancy.platform_config(db)
    if row is None:
        db.add(PlatformSetting(key="general", value=value))
    else:
        row.value = value
    log(db, p, "settings.update", before=before, after=value)
    return value


@router.put("/smtp")
def save_smtp(body: SMTPUpdate, db: DB, p: CurrentUser):
    from app.core.crypto import encrypt_json
    from app.services.platform_mail import configuration, public
    if body.security == "none" or not body.enabled:
        raise ValidationFailed("Platform account email requires an enabled SSL or STARTTLS sender")
    row = db.get(PlatformSetting, "smtp")
    cfg = configuration(db)
    same = (body.host, body.port, body.username, body.security) == (cfg.auth_smtp_host, cfg.auth_smtp_port, cfg.auth_smtp_username, cfg.auth_smtp_security)
    value = body.model_dump(mode="json", exclude={"password"})
    value["password"] = body.password.get_secret_value() if body.password is not None else (cfg.auth_smtp_password or "") if same else ""
    if body.username and not value["password"]:
        raise ValidationFailed("Enter the SMTP password when changing the server or username")
    encrypted = {"encrypted": encrypt_json(value, "platform:smtp")}
    if row is None:
        db.add(PlatformSetting(key="smtp", value=encrypted))
    else:
        row.value = encrypted
    db.flush()
    log(db, p, "smtp.update", after={"host": body.host, "port": body.port, "sender": str(body.sender)})
    return public(db)


@router.post("/smtp/check")
def check_smtp(db: DB, p: CurrentUser):
    import smtplib
    import ssl
    from app.services.platform_mail import configuration
    cfg = configuration(db)
    if not cfg.auth_smtp_host or not cfg.auth_smtp_from:
        raise ValidationFailed("Save the platform sender first")
    try:
        transport = smtplib.SMTP_SSL if cfg.auth_smtp_security == "ssl" else smtplib.SMTP
        kwargs = {"context": ssl.create_default_context()} if cfg.auth_smtp_security == "ssl" else {}
        with transport(cfg.auth_smtp_host, cfg.auth_smtp_port, timeout=15, **kwargs) as smtp:
            smtp.ehlo()
            if cfg.auth_smtp_security == "starttls":
                smtp.starttls(context=ssl.create_default_context())
                smtp.ehlo()
            if cfg.auth_smtp_username:
                smtp.login(cfg.auth_smtp_username, cfg.auth_smtp_password)
    except (smtplib.SMTPException, OSError):
        raise ValidationFailed("SMTP connection or authentication failed. Check host, port, encryption and app password.") from None
    log(db, p, "smtp.check")
    return {"status": "connected", "message": "SMTP connection and authentication succeeded. No email was sent."}


@router.get("/audit")
def audit_history(db: DB, page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100)):
    q = select(AuditLog).where(AuditLog.action.startswith("platform."))
    total = db.scalar(select(func.count()).select_from(q.subquery())) or 0
    return S.page([{**S.audit_log(x), "tenant_id": str(x.tenant_id) if x.tenant_id else None}
                   for x in db.scalars(q.order_by(AuditLog.ts.desc(), AuditLog.id).offset((page-1)*page_size).limit(page_size))], total, page, page_size)


@router.get("/tenants/{tenant_id}/statements/{statement_id}/file")
def statement_file(tenant_id: uuid.UUID, statement_id: uuid.UUID, db: DB, p: CurrentUser):
    from app.statements import storage
    tenant(db, tenant_id)
    st = db.scalar(select(Statement).where(Statement.id == statement_id, Statement.tenant_id == tenant_id, Statement.deleted_at.is_(None)))
    if st is None or st.file is None or st.file.tenant_id != tenant_id:
        raise NotFound("Statement file not found in this workspace")
    path = storage.resolve("statements", tenant_id, st.file.storage_path)
    log(db, p, "statement.download", tenant_id, st.id)
    db.commit()
    return FileResponse(path, filename=st.file.original_filename, media_type=st.file.mime_type or "application/octet-stream",
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/tenants/{tenant_id}/statements/{statement_id}/screenshot")
def screenshot(tenant_id: uuid.UUID, statement_id: uuid.UUID, db: DB, p: CurrentUser):
    from app.models import SystemSetting
    from app.statements import storage
    tenant(db, tenant_id)
    st = db.scalar(select(Statement).where(Statement.id == statement_id, Statement.tenant_id == tenant_id,
                                         Statement.deleted_at.is_(None)))
    if st is None:
        raise NotFound("Statement not found in this workspace")
    evidence = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == tenant_id,
                                                   SystemSetting.key == f"statement_evidence:{st.id}"))
    if evidence is None:
        raise NotFound("No bank screenshot was captured for this statement")
    path = storage.resolve("bank_evidence", tenant_id, evidence.value["path"])
    log(db, p, "statement.screenshot.view", tenant_id, st.id)
    db.commit()
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


# This remains available to a workspace owner when its subscription needs attention.
subscription_router = APIRouter(tags=["subscription"])


@subscription_router.get("/subscription")
def own_subscription(db: DB, p: CurrentUser):
    if p.user.is_platform_admin:
        raise Forbidden("Platform administrators do not use a customer subscription")
    if p.role not in ("owner", "admin"):
        raise Forbidden("Workspace administrator access is required")
    return tenant_json(db, tenant(db, p.tenant_id))
