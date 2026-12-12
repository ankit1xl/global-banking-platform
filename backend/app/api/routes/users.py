from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select, update

from app.api import serializers as S
from app.api.deps import DB, Principal, require
from app.audit.service import record as audit
from app.core.errors import Conflict, Forbidden, NotFound, ValidationFailed
from app.core.security import hash_password, validate_password_strength
from app.models.identity import Role, User, UserSession
from app.schemas.requests import UserCreate, UserUpdate
from app.services.seed import system_role

router = APIRouter(prefix="/users", tags=["users"])


def check_grant(db, p, role, permissions=None):
    granted = {x.code for x in system_role(db, role).permissions}
    if permissions is not None:
        granted &= set(permissions)
    if not granted <= p.permissions:
        raise Forbidden("You cannot grant permissions beyond your own access")


def effective_permissions(u: User) -> set[str]:
    perms = {x.code for x in u.role.permissions}
    configured = (u.preferences or {}).get("permissions")
    return perms & set(configured) if configured is not None else perms


def check_can_manage(p, u: User) -> None:
    """Nobody manages a user who holds more access than they do (that would be a way to take that access over)."""
    if u.id == p.user_id:
        return
    if u.role.code == "owner" and p.role != "owner":
        raise Forbidden("Only an owner can manage another owner")
    if not effective_permissions(u) <= p.permissions:
        raise Forbidden("You cannot manage a user who has more access than you")


@router.get("/permissions")
def permission_catalogue(p: Principal = require()) -> list[dict]:
    from app.core.permissions import catalogue
    return catalogue()


class InviteInput(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    role: str = "viewer"


class AcceptInvitation(BaseModel):
    token: str = Field(min_length=32, max_length=200)
    password: str = Field(min_length=12, max_length=1024)


@router.post("/invite", status_code=202)
def invite_user(body: InviteInput, request: Request, db: DB, p: Principal = require("users:manage")):
    from app.services.tenancy import capacity
    capacity(db, p.tenant_id, "users")
    import secrets
    from app.services.invitations import invite
    if body.role == "owner" and p.role != "owner":
        raise Forbidden("Only an owner can invite another owner")
    if body.role not in ("owner", "admin", "analyst", "viewer"):
        raise ValidationFailed("Unknown role")
    check_grant(db, p, body.role)
    if db.scalar(select(User.id).where(func.lower(User.email) == body.email.lower())):
        raise Conflict("A user with this email already exists")
    user = User(tenant_id=p.tenant_id, full_name=body.full_name, email=body.email.lower(),
        role_id=system_role(db, body.role).id, password_hash=hash_password(secrets.token_urlsafe(48)),
        is_active=False, preferences={"invited": True})
    db.add(user)
    db.flush()
    invite(db, user, p.user_id, str(request.base_url).rstrip("/"))
    audit(db, action="user.invite", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_type="user", entity_id=user.id)
    return {"status": "queued", "user_id": str(user.id)}


@router.post("/invitation/accept")
def accept_invitation(body: AcceptInvitation, db: DB):
    from app.models.system import SystemSetting
    from app.core.security import hash_token
    try:
        validate_password_strength(body.password)
    except ValueError as exc:
        raise ValidationFailed(str(exc)) from exc
    row = db.scalar(select(SystemSetting).where(SystemSetting.key.startswith("invitation:"),
        SystemSetting.value["hash"].astext == hash_token(body.token)).with_for_update())
    if row is None or row.value["used"] or datetime.fromisoformat(row.value["expires_at"]) <= datetime.now(UTC):
        raise ValidationFailed("Invitation is invalid or expired")
    user = db.scalar(select(User).where(User.id == uuid.UUID(row.key.split(":")[1]), User.tenant_id == row.tenant_id,
        User.deleted_at.is_(None)))
    if user is None or not (user.preferences or {}).get("invited"):
        raise ValidationFailed("Invitation is no longer valid")
    user.password_hash = hash_password(body.password)
    user.password_changed_at = datetime.now(UTC)
    user.is_active = True
    user.email_verified_at = datetime.now(UTC)
    user.preferences = {**user.preferences, "invited": False}
    row.value = {**row.value, "used": True}
    audit(db, action="user.invitation.accept", tenant_id=user.tenant_id, actor_user_id=user.id, entity_type="user", entity_id=user.id)
    return {"status": "accepted"}


@router.post("/{user_id}/resend-invitation", status_code=202)
def resend(user_id: uuid.UUID, request: Request, db: DB, p: Principal = require("users:manage")):
    from app.services.invitations import invite
    user = db.scalar(select(User).where(User.id == user_id, User.tenant_id == p.tenant_id, User.deleted_at.is_(None)))
    if user is None:
        raise NotFound("User not found")
    if not (user.preferences or {}).get("invited"):
        raise ValidationFailed("This user has already accepted their invitation")
    check_can_manage(p, user)
    invite(db, user, p.user_id, str(request.base_url).rstrip("/"))
    audit(db, action="user.invitation.resend", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_type="user", entity_id=user.id)
    return {"status": "queued"}


@router.get("")
def list_users(db: DB, p: Principal = require("users:manage")) -> list[dict]:
    users = db.scalars(select(User).where(User.tenant_id == p.tenant_id, User.deleted_at.is_(None))
                       .order_by(User.full_name)).all()
    return [S.user(u) for u in users]


@router.get("/roles")
def roles(db: DB, p: Principal = require("settings:read")) -> list[dict]:
    from app.core.permissions import SYSTEM_ROLES
    order = list(SYSTEM_ROLES)
    rs = db.scalars(select(Role).where(Role.tenant_id.is_(None))).all()
    rs.sort(key=lambda r: order.index(r.code) if r.code in order else len(order))
    return [{"code": r.code, "name": r.name, "is_system": r.is_system,
             "description": SYSTEM_ROLES.get(r.code, {}).get("description", ""),
             "permissions": sorted(x.code for x in r.permissions)} for r in rs]


@router.post("", status_code=201)
def create_user(body: UserCreate, db: DB, p: Principal = require("users:manage")) -> dict:
    from app.services.tenancy import capacity
    capacity(db, p.tenant_id, "users")
    if body.role == "owner" and p.role != "owner":
        raise Forbidden("Only an owner can create another owner")
    check_grant(db, p, body.role)
    try:
        validate_password_strength(body.password)
    except ValueError as exc:
        raise ValidationFailed(str(exc)) from exc
    if db.scalar(select(User.id).where(func.lower(User.email) == body.email.lower())):
        raise Conflict("A user with this email already exists")
    u = User(tenant_id=p.tenant_id, email=body.email.lower(), full_name=body.full_name,
             password_hash=hash_password(body.password), role_id=system_role(db, body.role).id,
             password_changed_at=datetime.now(UTC))
    db.add(u)
    db.flush()
    db.refresh(u)
    audit(db, action="user.create", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_type="user",
          entity_id=u.id, after={"email": u.email, "role": body.role}, ip=p.ip)
    return S.user(u)


@router.patch("/{user_id}")
def update_user(user_id: uuid.UUID, body: UserUpdate, db: DB, p: Principal = require("users:manage")) -> dict:
    u = db.scalar(select(User).where(User.id == user_id, User.tenant_id == p.tenant_id, User.deleted_at.is_(None)))
    if u is None:
        raise NotFound("User not found")
    before = {"role": u.role.code, "is_active": u.is_active, "full_name": u.full_name}
    if u.is_platform_admin:
        raise Forbidden("Platform administrator accounts must be managed separately")
    # Every change to another user (email, activation, scope, role) is gated on the target's current access.
    check_can_manage(p, u)
    if body.is_active is True and not u.is_active and not (u.preferences or {}).get("invited"):
        from app.services.tenancy import capacity
        capacity(db, p.tenant_id, "users")
    if body.role or "permissions" in body.model_fields_set:
        check_grant(db, p, body.role or u.role.code, body.permissions)
    if body.email is not None and body.email.lower() != u.email:
        if db.scalar(select(User.id).where(func.lower(User.email) == body.email.lower(), User.id != u.id)):
            raise Conflict("A user with this email already exists")
        u.email = body.email.lower()
        u.email_verified_at = None
        from app.models.identity import AuthToken
        db.execute(update(AuthToken).where(AuthToken.user_id == u.id, AuthToken.used_at.is_(None))
                   .values(used_at=datetime.now(UTC)))
        u.preferences = {**(u.preferences or {}), "email_verification_required": True}
        db.execute(update(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))
                   .values(revoked_at=datetime.now(UTC), revoke_reason="email_changed"))
        from app.models.system import SystemSetting
        invitation = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == p.tenant_id,
            SystemSetting.key == f"invitation:{u.id}").with_for_update())
        if invitation:
            invitation.value = {**invitation.value, "used": True}
    if "account_ids" in body.model_fields_set or "permissions" in body.model_fields_set:
        if u.id == p.user_id:
            raise ValidationFailed("You cannot change your own access configuration")
        if body.account_ids is None and "account_ids" in body.model_fields_set:
            # Lifting an account restriction restores the organisation-wide permissions of the role.
            check_grant(db, p, body.role or u.role.code, body.permissions if "permissions" in body.model_fields_set else None)
        from app.models.banking import BankAccount
        if body.account_ids is not None:
            ids = set(body.account_ids)
            visible = set(db.scalars(select(BankAccount.id).where(BankAccount.tenant_id == p.tenant_id,
                BankAccount.id.in_(ids), BankAccount.deleted_at.is_(None))))
            if ids != visible:
                raise ValidationFailed("Account access must belong to your organisation")
        requested_role = system_role(db, body.role or u.role.code)
        if body.permissions is not None and not set(body.permissions) <= {x.code for x in requested_role.permissions}:
            raise ValidationFailed("Permissions cannot exceed the selected role")
        prefs = dict(u.preferences or {})
        if "account_ids" in body.model_fields_set:
            prefs["account_ids"] = [str(a) for a in body.account_ids] if body.account_ids is not None else None
        if "permissions" in body.model_fields_set:
            prefs["permissions"] = body.permissions
        u.preferences = prefs
    if body.role and body.role != u.role.code:
        if (body.role == "owner" or u.role.code == "owner") and p.role != "owner":
            raise Forbidden("Only an owner can change owner roles")
        if u.id == p.user_id:
            raise ValidationFailed("You cannot change your own role")
        u.role_id = system_role(db, body.role).id
    if body.is_active is not None:
        if u.id == p.user_id and not body.is_active:
            raise ValidationFailed("You cannot deactivate yourself")
        u.is_active = body.is_active
        if not body.is_active:
            from app.models.system import SystemSetting
            invitation = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == p.tenant_id,
                SystemSetting.key == f"invitation:{u.id}").with_for_update())
            if invitation:
                invitation.value = {**invitation.value, "used": True}
            u.preferences = {**(u.preferences or {}), "invited": False}
            db.execute(update(UserSession).where(UserSession.user_id == u.id, UserSession.revoked_at.is_(None))
                       .values(revoked_at=datetime.now(UTC), revoke_reason="deactivated"))
    if body.full_name:
        u.full_name = body.full_name
    db.flush()
    db.refresh(u)
    audit(db, action="user.update", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_type="user",
          entity_id=u.id, before=before, after=body.model_dump(exclude_unset=True, mode="json"), ip=p.ip)
    return S.user(u)


@router.get("/{user_id}/activity")
def user_activity(user_id: uuid.UUID, db: DB, p: Principal = require("users:manage")):
    from app.models.system import AuditLog
    if db.scalar(select(User.id).where(User.id == user_id, User.tenant_id == p.tenant_id)) is None:
        raise NotFound("User not found")
    return [S.audit_log(a) for a in db.scalars(select(AuditLog).where(AuditLog.tenant_id == p.tenant_id,
        AuditLog.actor_user_id == user_id).order_by(AuditLog.ts.desc()).limit(100))]
