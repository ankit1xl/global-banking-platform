"""Operator-only CLI provisioning. Public and tenant user APIs cannot grant this flag."""
import secrets
from datetime import UTC, datetime
from pydantic import EmailStr, TypeAdapter
from sqlalchemy import func, select, text

from app.audit.service import record
from app.core.errors import Conflict
from app.core.security import hash_password
from app.models import Organization, User
from app.services.seed import bootstrap_tenant, seed_reference_data, system_role


def create(db, email, name):
    email = str(TypeAdapter(EmailStr).validate_python(email)).lower()
    db.execute(text("SELECT pg_advisory_xact_lock(1748123903)"))
    if db.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise Conflict("An account already uses this email. Existing users are never silently promoted.")
    seed_reference_data(db)
    org = db.scalar(select(Organization).where(Organization.slug == "platform-administration"))
    if org is None:
        org = Organization(name="Platform Administration", slug="platform-administration", timezone="Asia/Kolkata",
                           reporting_currency="INR", demo_mode=False)
        db.add(org)
        db.flush()
        bootstrap_tenant(db, org.id)
    elif org.status != "active" or org.deleted_at is not None:
        raise Conflict("Platform administration workspace is inactive")
    password = "Sa!" + secrets.token_urlsafe(24) + "7z"
    user = User(tenant_id=org.id, email=email, full_name=name, password_hash=hash_password(password),
        role_id=system_role(db, "owner").id, is_active=True, is_platform_admin=True,
        password_changed_at=datetime.now(UTC), preferences={"provisioned_by_operator": True})
    db.add(user)
    db.flush()
    record(db, action="platform.admin.create", tenant_id=org.id, actor_type="system", actor_label="operator-cli",
           entity_type="user", entity_id=user.id, after={"email": email, "is_platform_admin": True})
    return password
