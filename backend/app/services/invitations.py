"""Single-use, expiring invitation links; only token hashes remain in settings."""
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage

from sqlalchemy import select

from app.automation.queue import enqueue
from app.core.crypto import encrypt_json, decrypt_json
from app.core.security import hash_token
from app.models.system import SystemSetting
from app.models.identity import User


def invite(db, user, actor, origin):
    token = secrets.token_urlsafe(48)
    key = f"invitation:{user.id}"
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == user.tenant_id, SystemSetting.key == key).with_for_update())
    if row is None:
        row = SystemSetting(tenant_id=user.tenant_id, key=key)
        db.add(row)
    row.value = {"hash": hash_token(token), "expires_at": (datetime.now(UTC) + timedelta(days=2)).isoformat(), "used": False}
    row.updated_by = actor
    enqueue(db, tenant_id=user.tenant_id, job_type="invitation_email", created_by=actor,
        payload={"encrypted": encrypt_json({"token": token, "user_id": str(user.id), "origin": origin}, f"invite:{user.tenant_id}"), "user_requested_delivery": True})


def send(ctx):
    from app.services.smtp import submit
    data = decrypt_json(ctx.job.payload["encrypted"], f"invite:{ctx.job.tenant_id}")
    user = ctx.db.scalar(select(User).where(User.id == uuid.UUID(data["user_id"]), User.tenant_id == ctx.job.tenant_id, User.deleted_at.is_(None)))
    row = ctx.db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == ctx.job.tenant_id, SystemSetting.key == f"invitation:{data['user_id']}"))
    if user is None or row is None or row.value["used"] or row.value["hash"] != hash_token(data["token"]) or datetime.fromisoformat(row.value["expires_at"]) <= datetime.now(UTC):
        return {"skipped": "Invitation expired, replaced or accepted"}
    message = EmailMessage()
    message["Subject"] = "Invitation to Meridian"
    message["To"] = user.email
    message["Message-ID"] = f"<invitation-{ctx.job.id}@meridian.local>"
    message.set_content(f"Hello {user.full_name},\nYou have been invited to Meridian. Set your password within 48 hours:\n"
        f"{data['origin']}/accept-invitation#token={data['token']}\nIf you did not expect this invitation, ignore it.")
    ctx.progress(60, "Submitting invitation to SMTP")
    submit(ctx.db, ctx.job.tenant_id, message, [user.email], delivery_job=ctx.job)
    return {"email_sent": True, "status": "accepted_by_smtp"}
