"""Account-bound encrypted outgoing mail settings; passwords never enter API responses."""
from types import SimpleNamespace
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr
from sqlalchemy import select

from app.core.crypto import decrypt_json, encrypt_json
from app.core.config import get_settings
from app.models.system import SystemSetting


class MailUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    host: str = Field(min_length=1, max_length=253, pattern=r"^[a-zA-Z0-9.-]+$")
    port: int = Field(default=587, ge=1, le=65535)
    sender: EmailStr
    username: str = Field(default="", max_length=254)
    password: SecretStr | None = Field(default=None, max_length=4096)
    security: Literal["starttls", "ssl"] = "starttls"


def row_for(db, account):
    return db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id,
        SystemSetting.key == f"account_smtp:{account.id}"))


def context(account):
    return f"smtp:{account.tenant_id}:{account.id}"


def public_settings(db, account):
    row = row_for(db, account)
    if row is None:
        return {"configured": False, "host": "", "port": 587, "sender": "",
                "username": "", "security": "starttls", "password_saved": False}
    value = decrypt_json(row.value["encrypted"], context(account))
    password = value.pop("password", "")
    return {**value, "configured": True, "password_saved": bool(password)}


def save_mail(db, account, body, user_id):
    row = row_for(db, account)
    previous = decrypt_json(row.value["encrypted"], context(account)) if row else {}
    value = body.model_dump(exclude={"password"}, mode="json")
    # Omitted password preserves it only for the same SMTP identity.
    same_identity = all(previous.get(k) == value.get(k) for k in ("host", "port", "username", "security"))
    value["password"] = (body.password.get_secret_value() if body.password is not None
                         else previous.get("password", "") if same_identity else "")
    if row is None:
        row = SystemSetting(tenant_id=account.tenant_id, key=f"account_smtp:{account.id}")
        db.add(row)
    row.value = {"encrypted": encrypt_json(value, context(account))}
    row.updated_by = user_id
    db.flush()


def mail_settings(db, account):
    row = row_for(db, account)
    if row is None:
        from app.services.smtp import configuration
        value = configuration(db, account.tenant_id)
        if value and value["enabled"]:
            return SimpleNamespace(smtp_host=value["host"], smtp_port=value["port"], smtp_from=value["sender"],
                smtp_username=value["username"], smtp_password=value["password"], smtp_security=value["security"])
        default = get_settings()
        if default.smtp_host and default.smtp_from:
            return default  # Existing installations can retain their environment sender.
        from app.services.platform_mail import configuration
        platform = configuration(db)
        if platform.auth_smtp_host and platform.auth_smtp_from:
            # SaaS workspaces can send required target warnings through the platform
            # sender without reading another customer's SMTP settings.
            return SimpleNamespace(smtp_host=platform.auth_smtp_host, smtp_port=platform.auth_smtp_port,
                smtp_from=platform.auth_smtp_from, smtp_username=platform.auth_smtp_username,
                smtp_password=platform.auth_smtp_password, smtp_security=platform.auth_smtp_security)
        return default
    value = decrypt_json(row.value["encrypted"], context(account))
    return SimpleNamespace(smtp_host=value["host"], smtp_port=value["port"], smtp_from=value["sender"],
        smtp_username=value["username"], smtp_password=value["password"], smtp_security=value["security"])


def ready(db, account):
    s = mail_settings(db, account)
    return bool(s.smtp_host and s.smtp_from)


def submit_message(db, account, message, recipients, job):
    """Use account → organisation → platform sender without repeating accepted recipients."""
    import smtplib
    import ssl
    from app.integrations.base.adapter import ConfigurationMissing, ProviderUnavailable
    from app.services.smtp import configuration
    organisation = configuration(db, account.tenant_id)
    if organisation and not organisation["enabled"]:
        raise ConfigurationMissing("Organisation SMTP is disabled")
    cfg = mail_settings(db, account)
    if not cfg.smtp_host or not cfg.smtp_from:
        raise ConfigurationMissing("Configure the account, organisation or platform email sender first")
    accepted = set((job.payload or {}).get("smtp_accepted", []))
    pending = [r for r in dict.fromkeys(recipients) if r not in accepted]
    if not pending:
        return
    message["From"] = cfg.smtp_from
    try:
        transport = smtplib.SMTP_SSL if cfg.smtp_security == "ssl" else smtplib.SMTP
        kwargs = {"context": ssl.create_default_context()} if cfg.smtp_security == "ssl" else {}
        with transport(cfg.smtp_host, cfg.smtp_port, timeout=30, **kwargs) as smtp:
            smtp.ehlo()
            if cfg.smtp_security == "starttls":
                smtp.starttls(context=ssl.create_default_context())
                smtp.ehlo()
            if cfg.smtp_username:
                smtp.login(cfg.smtp_username, cfg.smtp_password)
            refused = smtp.send_message(message, to_addrs=pending)
            accepted.update(r for r in pending if r not in refused)
            job.payload = {**job.payload, "smtp_accepted": sorted(accepted)}
            db.commit()
            if refused:
                raise ProviderUnavailable("SMTP refused one or more alert recipients")
    except smtplib.SMTPAuthenticationError:
        raise ConfigurationMissing("SMTP authentication was rejected. Check the account sender or platform SMTP settings.") from None
    except (smtplib.SMTPException, OSError):
        raise ProviderUnavailable("SMTP submission failed. Check the configured sender and network access.") from None
