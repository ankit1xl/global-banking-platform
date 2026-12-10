"""Encrypted platform sender. Never returned by tenant APIs."""
from types import SimpleNamespace
from app.core.config import get_settings
from app.core.crypto import decrypt_json
from app.models.platform import PlatformSetting


def configuration(db=None):
    settings = get_settings()
    row = db.get(PlatformSetting, "smtp") if db is not None else None
    if row is None:
        return settings
    data = decrypt_json(row.value["encrypted"], "platform:smtp")
    return SimpleNamespace(public_app_url=settings.public_app_url,
        **{f"auth_smtp_{key}": data[value] for key, value in {
            "host": "host", "port": "port", "from": "sender", "username": "username",
            "password": "password", "security": "security"}.items()})


def public(db):
    cfg = configuration(db)
    return {"host": cfg.auth_smtp_host or "", "port": cfg.auth_smtp_port, "sender": cfg.auth_smtp_from or "",
            "username": cfg.auth_smtp_username or "", "security": cfg.auth_smtp_security,
            "password_saved": bool(cfg.auth_smtp_password),
            "configured": bool(cfg.auth_smtp_host and cfg.auth_smtp_from)}
