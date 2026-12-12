"""Request dependencies: DB session, current user, RBAC and request context."""
from __future__ import annotations

import ipaddress
import uuid
from dataclasses import dataclass, field
from typing import Annotated

import jwt
from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import Forbidden, Unauthorized
from app.core.security import decode_access_token
from app.database.session import get_db
from app.models.identity import User, UserSession

DB = Annotated[Session, Depends(get_db)]


@dataclass
class Principal:
    user: User
    tenant_id: uuid.UUID
    session_id: uuid.UUID
    role: str
    permissions: set[str] = field(default_factory=set)
    ip: str | None = None
    user_agent: str | None = None
    request_id: str | None = None

    @property
    def user_id(self) -> uuid.UUID:
        return self.user.id

    def has(self, perm: str) -> bool:
        return perm in self.permissions


def client_ip(request: Request) -> str | None:
    host = request.client.host if request.client else None
    try:
        return str(ipaddress.ip_address(host)) if host else None
    except ValueError:
        return None


def get_principal(request: Request, db: DB) -> Principal:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise Unauthorized("Authentication required")
    try:
        claims = decode_access_token(header[7:].strip())
    except jwt.ExpiredSignatureError as exc:
        raise Unauthorized("Access token expired", code="token_expired") from exc
    except jwt.PyJWTError as exc:
        raise Unauthorized("Invalid access token") from exc

    session = db.get(UserSession, uuid.UUID(claims["sid"]))
    if session is None or session.revoked_at is not None:
        raise Unauthorized("Session is no longer valid", code="session_revoked")
    user = db.scalar(select(User).where(User.id == uuid.UUID(claims["sub"]), User.deleted_at.is_(None)))
    if user is None or not user.is_active or str(user.tenant_id) != claims["tid"]:
        raise Unauthorized("User is not active")
    from app.services.tenancy import ensure_access
    ensure_access(db, user.tenant_id, business=False)
    if (user.preferences or {}).get("email_verification_required") and user.email_verified_at is None:
        raise Forbidden("Verify your email address before accessing this workspace", code="email_verification_required")
    perms = {p.code for p in user.role.permissions}
    configured = (user.preferences or {}).get("permissions")
    if configured is not None:
        perms &= set(configured)
    account_ids = (user.preferences or {}).get("account_ids")
    if account_ids is not None:
        # Administrative access is organisation-wide. A restricted user cannot use global management APIs.
        from app.core.permissions import ORG_WIDE_ONLY
        perms -= ORG_WIDE_ONLY
        db.info["account_access"] = [uuid.UUID(a) for a in account_ids]
        db.info["access_user_id"] = user.id
    return Principal(user=user, tenant_id=user.tenant_id, session_id=session.id, role=user.role.code,
                     permissions=perms, ip=client_ip(request), user_agent=request.headers.get("user-agent"),
                     request_id=getattr(request.state, "request_id", None))


CurrentUser = Annotated[Principal, Depends(get_principal)]


def _tenant_principal(principal: Principal, db: Session) -> Principal:
    """A workspace member acting inside their own organisation (never a platform administrator)."""
    if principal.user.is_platform_admin:
        raise Forbidden("Use the platform management panel to manage organisations and tenant data", code="platform_admin_scope")
    from app.services.tenancy import ensure_access
    ensure_access(db, principal.tenant_id)
    return principal


def require(*perms: str):
    def _dep(principal: CurrentUser, db: DB) -> Principal:
        _tenant_principal(principal, db)
        missing = [p for p in perms if not principal.has(p)]
        if missing:
            raise Forbidden("You do not have permission to perform this action", details={"missing": missing})
        return principal

    return Depends(_dep)


def tenant_user(principal: CurrentUser, db: DB) -> Principal:
    return _tenant_principal(principal, db)


# Routes that check permissions themselves (per resource) still need the tenant guard: use this instead of CurrentUser.
TenantUser = Annotated[Principal, Depends(tenant_user)]


def platform_admin(principal: CurrentUser, db: DB) -> Principal:
    if not principal.user.is_platform_admin:
        raise Forbidden("Super Admin access is required")
    db.info.pop("account_access", None)
    db.info.pop("access_user_id", None)
    return principal
