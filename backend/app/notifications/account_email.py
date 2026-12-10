"""Platform-owned SMTP for account security; never borrows customer SMTP settings."""
import smtplib
import ssl
import uuid
from datetime import UTC, datetime
from email.message import EmailMessage
from html import escape

from sqlalchemy import select

from app.core.crypto import decrypt_json
from app.core.security import hash_token
from app.integrations.base.adapter import ConfigurationMissing, ProviderUnavailable
from app.models.identity import AuthToken, User


def send(ctx):
    from app.services.platform_mail import configuration
    cfg = configuration(ctx.db)
    if not cfg.auth_smtp_host or not cfg.auth_smtp_from:
        raise ConfigurationMissing("Platform account-email SMTP is not configured")
    data = decrypt_json(ctx.job.payload["encrypted"], f"account-email:{ctx.job.tenant_id}")
    action = ctx.db.scalar(select(AuthToken).where(AuthToken.id == uuid.UUID(data["action_id"]),
        AuthToken.tenant_id == ctx.job.tenant_id))
    if (action is None or action.used_at is not None or action.expires_at <= datetime.now(UTC)
            or action.token_hash != hash_token(data["token"])):
        return {"skipped": "Account link expired, replaced or already used"}
    user = ctx.db.scalar(select(User).where(User.id == action.user_id, User.tenant_id == ctx.job.tenant_id,
        User.deleted_at.is_(None), User.is_active.is_(True)))
    if user is None or user.email.lower() != action.email.lower():
        return {"skipped": "Account unavailable"}
    verify = action.purpose == "verify_email"
    title = "Verify your email address" if verify else "Reset your password"
    path = "verify-email" if verify else "reset-password"
    url = f"{cfg.public_app_url}/{path}#token={data['token']}"
    lifetime = "24 hours" if verify else "30 minutes"
    message = EmailMessage()
    message["Subject"] = f"{title} | Meridian"
    message["From"] = cfg.auth_smtp_from
    message["To"] = user.email
    message["Message-ID"] = f"<account-{ctx.job.id}@meridian.local>"
    message.set_content(f"Hello {user.full_name},\n\n{title}:\n{url}\n\n"
        f"This link expires in {lifetime} and can be used once. If you did not request it, ignore this email.\n"
        "Your password will not change until you choose a new one.")
    message.add_alternative(f'''<!doctype html><html><body style="margin:0;background:#edf1f6;font-family:Arial,sans-serif;color:#17263b">
<table role="presentation" width="100%"><tr><td align="center" style="padding:32px 12px"><table role="presentation" width="560" style="width:100%;max-width:560px;background:white;border-radius:18px">
<tr><td style="padding:28px;background:#10243d;color:white;border-radius:18px 18px 0 0"><p style="font-size:11px;letter-spacing:3px">MERIDIAN / ACCOUNT SECURITY</p><h1 style="font-size:28px">{title}</h1></td></tr>
<tr><td style="padding:28px"><p>Hello {escape(user.full_name)},</p><p style="line-height:1.8">Use the button below to {"verify your email and activate your workspace" if verify else "choose a new password for your account"}.</p>
<p style="margin:28px 0"><a href="{escape(url, quote=True)}" style="display:inline-block;background:#183e68;color:white;padding:14px 22px;border-radius:8px;text-decoration:none;font-weight:bold">{title}</a></p>
<p style="font-size:13px;color:#67768a;line-height:1.8">The link expires in {lifetime} and works once. If you did not request this email, ignore it. Never share your password, bank OTP or this link.</p></td></tr></table></td></tr></table></body></html>''', subtype="html")
    ctx.progress(50, "Submitting account security email")
    try:
        transport = smtplib.SMTP_SSL if cfg.auth_smtp_security == "ssl" else smtplib.SMTP
        kwargs = {"context": ssl.create_default_context()} if cfg.auth_smtp_security == "ssl" else {}
        with transport(cfg.auth_smtp_host, cfg.auth_smtp_port, timeout=30, **kwargs) as smtp:
            smtp.ehlo()
            if cfg.auth_smtp_security == "starttls":
                smtp.starttls(context=ssl.create_default_context())
                smtp.ehlo()
            if cfg.auth_smtp_username:
                smtp.login(cfg.auth_smtp_username, cfg.auth_smtp_password)
            if smtp.send_message(message, to_addrs=[user.email]):
                raise ConfigurationMissing("Account email recipient was refused by SMTP")
    except smtplib.SMTPAuthenticationError:
        raise ConfigurationMissing("Platform account-email SMTP authentication was rejected") from None
    except (smtplib.SMTPException, OSError):
        raise ProviderUnavailable("Platform account email could not be submitted; check SMTP and network access") from None
    # Keep the durable action id; erase the recoverable raw token after SMTP acceptance.
    ctx.job.payload = {"action_id": str(action.id)}
    return {"email_sent": True, "status": "accepted_by_smtp"}
