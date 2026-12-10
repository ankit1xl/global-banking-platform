"""Tenant-bound SMTP configuration and provider-acknowledged submission."""
import smtplib
import socket
import ssl
from email.message import EmailMessage
from email.utils import formataddr
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr
from sqlalchemy import select

from app.core.crypto import decrypt_json, encrypt_json
from app.integrations.base.adapter import ConfigurationMissing, ProviderUnavailable
from app.models.system import SystemSetting


class SMTPUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    host: str = Field(min_length=1, max_length=253, pattern=r"^[a-zA-Z0-9.-]+$")
    port: int = Field(default=587, ge=1, le=65535)
    security: Literal["none", "ssl", "starttls"] = "starttls"
    username: str = Field(default="", max_length=254)
    password: SecretStr | None = Field(default=None, max_length=4096)
    sender: EmailStr
    from_name: str = Field(default="Meridian", max_length=100, pattern=r"^[^\r\n]*$")
    reply_to: EmailStr | None = None
    default_recipient: EmailStr | None = None
    enabled: bool = True


def configuration(db, tenant_id):
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == tenant_id, SystemSetting.key == "smtp"))
    return decrypt_json(row.value["encrypted"], f"smtp:{tenant_id}") if row else None


def public(db, tenant_id):
    value = configuration(db, tenant_id)
    if value is None:
        return {"configured": False}
    password = value.pop("password", "")
    return {**value, "configured": True, "password_saved": bool(password)}


def save(db, tenant_id, body, user_id):
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == tenant_id, SystemSetting.key == "smtp").with_for_update())
    old = configuration(db, tenant_id) or {}
    value = body.model_dump(mode="json", exclude={"password"})
    same = all(old.get(k) == value.get(k) for k in ("host", "port", "username", "security"))
    value["password"] = body.password.get_secret_value() if body.password is not None else old.get("password", "") if same else ""
    if row is None:
        row = SystemSetting(tenant_id=tenant_id, key="smtp")
        db.add(row)
    row.value = {"encrypted": encrypt_json(value, f"smtp:{tenant_id}")}
    row.updated_by = user_id
    db.flush()


def submit(db, tenant_id, message: EmailMessage | None = None, recipients=None, delivery_job=None):
    cfg = configuration(db, tenant_id)
    if not cfg or not cfg["enabled"]:
        raise ConfigurationMissing("Save and enable SMTP in Settings first")
    accepted = set((delivery_job.payload or {}).get("smtp_accepted", [])) if delivery_job else set()
    pending = [r for r in dict.fromkeys(recipients or []) if r not in accepted]
    if message is not None and not pending:
        return
    try:
        transport = smtplib.SMTP_SSL if cfg["security"] == "ssl" else smtplib.SMTP
        kwargs = {"context": ssl.create_default_context()} if cfg["security"] == "ssl" else {}
        with transport(cfg["host"], cfg["port"], timeout=30, **kwargs) as smtp:
            smtp.ehlo()
            if cfg["security"] == "starttls":
                smtp.starttls(context=ssl.create_default_context())
                smtp.ehlo()
            if cfg["username"]:
                smtp.login(cfg["username"], cfg["password"])
            if message is not None:
                message["From"] = formataddr((cfg["from_name"], cfg["sender"]))
                if cfg.get("reply_to"):
                    message["Reply-To"] = cfg["reply_to"]
                refused = smtp.send_message(message, to_addrs=pending)
                if delivery_job is not None:
                    accepted.update(r for r in pending if r not in refused)
                    delivery_job.payload = {**delivery_job.payload, "smtp_accepted": sorted(accepted)}
                    delivery_job.result = {**(delivery_job.result or {}), "email_sent": not bool(refused),
                        "status": "accepted_by_smtp" if not refused else "partially_accepted_by_smtp"}
                    db.commit()
                if refused:
                    raise ProviderUnavailable("SMTP refused one or more recipients; review before retrying")
    except smtplib.SMTPAuthenticationError as exc:
        raise ConfigurationMissing(f"SMTP authentication rejected (code {exc.smtp_code}). Check the SMTP username and app password; your provider may require SMTP access to be enabled.") from None
    except ssl.SSLCertVerificationError:
        raise ConfigurationMissing("SMTP TLS certificate verification failed. Check the SMTP host and the computer's trusted certificates.") from None
    except ssl.SSLError:
        raise ConfigurationMissing("SMTP TLS handshake failed. Check that the port matches the selected SSL/STARTTLS encryption.") from None
    except smtplib.SMTPNotSupportedError:
        raise ConfigurationMissing("The SMTP server does not support the selected authentication or STARTTLS method. Check the provider's encryption settings.") from None
    except socket.gaierror:
        raise ProviderUnavailable("SMTP host could not be resolved. Check the hostname and network DNS connection.") from None
    except (TimeoutError, socket.timeout):
        raise ProviderUnavailable("SMTP connection timed out. Check the host, port and firewall/network access.") from None
    except ConnectionRefusedError:
        raise ProviderUnavailable("SMTP connection refused. Check the host and port and whether the server accepts SMTP connections.") from None
    except smtplib.SMTPResponseException as exc:
        raise ProviderUnavailable(f"SMTP server rejected the request (code {exc.smtp_code}). Check sender/recipient permissions and provider limits.") from None
    except OSError as exc:
        code = getattr(exc, "winerror", None) or exc.errno
        raise ProviderUnavailable(f"SMTP network connection failed (OS code {code}). Check firewall permissions and network access to the SMTP port.") from None
    except smtplib.SMTPException:
        raise ProviderUnavailable("SMTP submission failed; check provider settings") from None


def test_email(ctx):
    message = EmailMessage()
    message["Subject"] = "Meridian SMTP test"
    message["To"] = ctx.job.payload["recipient"]
    message.set_content("SMTP test requested by your organisation administrator.")
    ctx.progress(40, "Submitting test email to SMTP")
    submit(ctx.db, ctx.job.tenant_id, message, [ctx.job.payload["recipient"]], delivery_job=ctx.job)
    return {"email_sent": True, "status": "accepted_by_smtp"}
