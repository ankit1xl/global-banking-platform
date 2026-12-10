"""Public account lifecycle. Raw action tokens exist only inside encrypted mail jobs."""
import secrets
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select, text, update

from app.audit.service import record as audit
from app.automation.queue import enqueue
from app.core.config import get_settings
from app.core.crypto import encrypt_json
from app.core.errors import AppError, Forbidden, ValidationFailed
from app.core.security import hash_password, hash_token, validate_password_strength
from app.models.identity import AuthToken, Organization, User, UserSession
from app.models.system import SystemSetting
from app.services.auth import _slug
from app.services.seed import bootstrap_tenant, system_role

GENERIC_MESSAGE = "If this email can receive the requested account link, it will arrive shortly. Check Inbox and Spam."


def mail_ready(db=None):
    from app.services.platform_mail import configuration
    cfg = configuration(db)
    return bool(cfg.auth_smtp_host and cfg.auth_smtp_from)


def require_mail(db=None):
    if not mail_ready(db):
        raise AppError("Account email delivery is not configured. Contact the platform administrator.",
                       code="account_email_unavailable", status_code=503)


def _strength(password):
    try:
        validate_password_strength(password)
    except ValueError as exc:
        raise ValidationFailed(str(exc)) from exc


def _issue_action(db, user, purpose):
    now = datetime.now(UTC)
    latest = db.scalar(select(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == purpose, AuthToken.email == user.email)
                       .order_by(AuthToken.created_at.desc()).limit(1))
    if latest and latest.created_at > now - timedelta(seconds=60):
        return  # Cross-process email cooldown; public responses remain identical.
    db.execute(update(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == purpose,
                                      AuthToken.used_at.is_(None)).values(used_at=now))
    raw = secrets.token_urlsafe(48)
    action = AuthToken(tenant_id=user.tenant_id, user_id=user.id, purpose=purpose, email=user.email, token_hash=hash_token(raw),
        expires_at=now + (timedelta(hours=24) if purpose == "verify_email" else timedelta(minutes=30)))
    db.add(action)
    db.flush()
    enqueue(db, tenant_id=user.tenant_id, job_type="account_email", created_by=user.id,
        payload={"encrypted": encrypt_json({"action_id": str(action.id), "token": raw}, f"account-email:{user.tenant_id}")},
        idempotency_key=f"account-email:{action.id}", max_attempts=3, priority=30)
    audit(db, action=f"auth.{purpose}.requested", tenant_id=user.tenant_id, actor_user_id=user.id,
          entity_type="user", entity_id=user.id)


def register(db, body, ip):
    from app.services.tenancy import platform_config
    if not platform_config(db)["registration_enabled"]:
        raise Forbidden("New workspace registration is currently closed")
    require_mail(db)
    _strength(body.password)
    try:
        ZoneInfo(body.timezone)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValidationFailed("Choose a valid time zone") from exc
    password_hash = hash_password(body.password)
    # Serialize identity creation so simultaneous requests cannot create orphan workspaces.
    db.execute(text("SELECT pg_advisory_xact_lock(1748123903)"))
    email = str(body.email).lower().strip()
    existing = db.scalar(select(User).where(func.lower(User.email) == email).with_for_update(of=User))
    if existing:
        if (existing.preferences or {}).get("email_verification_required") and existing.email_verified_at is None and existing.is_active:
            _issue_action(db, existing, "verify_email")
        return
    org = Organization(name=body.organisation.strip(), slug=_slug(body.organisation),
        reporting_currency=body.reporting_currency, timezone=body.timezone, country_code=body.country_code, demo_mode=False)
    db.add(org)
    db.flush()
    user = User(tenant_id=org.id, email=email, full_name=body.full_name.strip(), password_hash=password_hash,
        role_id=system_role(db, "owner").id, password_changed_at=datetime.now(UTC), is_active=True,
        preferences={"email_verification_required": True})
    db.add(user)
    db.flush()
    bootstrap_tenant(db, org.id)
    db.add(SystemSetting(tenant_id=org.id, key="automation_mode", value={"named_only": True}))
    audit(db, action="auth.register", tenant_id=org.id, actor_user_id=user.id,
          entity_type="organization", entity_id=org.id, ip=ip)
    _issue_action(db, user, "verify_email")


def request_link(db, email, purpose):
    require_mail(db)
    user = db.scalar(select(User).where(func.lower(User.email) == str(email).lower().strip(),
        User.deleted_at.is_(None), User.is_active.is_(True)).with_for_update(of=User))
    if user is None:
        return
    if purpose == "verify_email" and user.email_verified_at is not None:
        return
    if purpose == "reset_password" and (user.preferences or {}).get("email_verification_required") and user.email_verified_at is None:
        return
    _issue_action(db, user, purpose)


def _consume(db, raw, purpose):
    candidate = db.scalar(select(AuthToken).where(AuthToken.token_hash == hash_token(raw), AuthToken.purpose == purpose))
    if candidate is None:
        raise ValidationFailed("This link is invalid, expired or already used. Request a new link.", code="invalid_action_token")
    # Every issuer/consumer locks the user before action tokens to prevent deadlocks.
    user = db.scalar(select(User).where(User.id == candidate.user_id, User.tenant_id == candidate.tenant_id,
        User.deleted_at.is_(None), User.is_active.is_(True)).with_for_update(of=User))
    action = db.scalar(select(AuthToken).where(AuthToken.id == candidate.id).with_for_update()
                       .execution_options(populate_existing=True))
    now = datetime.now(UTC)
    if action.used_at is not None or action.expires_at <= now:
        raise ValidationFailed("This link is invalid, expired or already used. Request a new link.", code="invalid_action_token")
    org = db.get(Organization, action.tenant_id)
    if user is None or org is None or org.deleted_at is not None or user.email.lower() != action.email.lower():
        raise ValidationFailed("This account is no longer available")
    action.used_at = now
    return user


def verify_email(db, raw):
    user = _consume(db, raw, "verify_email")
    user.email_verified_at = datetime.now(UTC)
    audit(db, action="auth.email_verified", tenant_id=user.tenant_id, actor_user_id=user.id,
          entity_type="user", entity_id=user.id)


def reset_password(db, raw, password):
    _strength(password)
    user = _consume(db, raw, "reset_password")
    now = datetime.now(UTC)
    user.password_hash = hash_password(password)
    user.password_changed_at = now
    user.failed_login_count, user.locked_until = 0, None
    db.execute(update(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
               .values(revoked_at=now, revoke_reason="password_reset"))
    db.execute(update(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == "reset_password",
                                      AuthToken.used_at.is_(None)).values(used_at=now))
    audit(db, action="auth.password_reset", tenant_id=user.tenant_id, actor_user_id=user.id,
          entity_type="user", entity_id=user.id)
