"""Account-scoped monitoring settings, separate from bank credentials."""
from decimal import Decimal
from typing import Literal
import uuid
from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator
from sqlalchemy import select

from app.core.config import get_settings
from app.models.system import SystemSetting


class CustomBalanceRule(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:16], pattern="^[a-f0-9]{16}$")
    name: str = Field(min_length=2, max_length=80)
    severity: Literal["info", "warning", "critical", "emergency"] = "warning"
    condition: Literal["below", "above"] = "below"
    threshold: Decimal = Field(ge=0, max_digits=20, decimal_places=4)
    enabled: bool = True


class MonitoringSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    verification_wait_seconds: int = Field(default=600, ge=60, le=720)
    email_enabled: bool = False
    repeat_notifications: bool = False
    use_default_recipient: bool = False
    recipients: list[EmailStr] = Field(default_factory=list, max_length=10)
    capture_statement_screenshot: bool = True
    bank_login_method: Literal["password", "qr"] = "password"
    advanced_alerts: bool = False
    custom_rules: list[CustomBalanceRule] = Field(default_factory=list, max_length=20)
    maximum_balance: Decimal | None = Field(default=None, ge=0, max_digits=20, decimal_places=4)
    target_balance: Decimal | None = Field(default=None, ge=0, max_digits=20, decimal_places=4)
    alert_below_target: bool = True
    alert_above_target: bool = False
    alert_on_change: bool = False
    stale_after_hours: int = Field(default=48, ge=1, le=8760)
    alert_on_stale: bool = False
    cooldown_minutes: int = Field(default=1440, ge=1, le=43200)
    recovery_notifications: bool = True

    @model_validator(mode="after")
    def require_recipient(self):
        if len({r.id for r in self.custom_rules}) != len(self.custom_rules):
            raise ValueError("Each custom alert must have a unique ID")
        if self.email_enabled and not self.recipients and not self.use_default_recipient:
            raise ValueError("Add an account-specific email recipient before enabling email alerts")
        return self


class MonitoringUpdate(MonitoringSettings):
    low_balance_threshold: Decimal | None = Field(default=None, ge=0)


def settings_for(db, account) -> MonitoringSettings:
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id,
        SystemSetting.key == f"account_monitoring:{account.id}"))
    # Existing saved accounts retain the per-run policy explicitly requested before
    # repeat controls existed. New accounts default to state transitions only.
    return MonitoringSettings.model_validate({"repeat_notifications": True, **row.value}) if row else MonitoringSettings(
        verification_wait_seconds=get_settings().browser_login_timeout_seconds)


def save_settings(db, account, settings, user_id):
    key = f"account_monitoring:{account.id}"
    # Serialise edits to the same account and its unique settings row.
    from app.models.banking import BankAccount
    db.execute(select(BankAccount.id).where(BankAccount.id == account.id).with_for_update())
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id,
                                               SystemSetting.key == key))
    if row is None:
        row = SystemSetting(tenant_id=account.tenant_id, key=key)
        db.add(row)
    row.value = settings.model_dump(mode="json")
    row.updated_by = user_id
    db.flush()


def mail_ready() -> bool:
    s = get_settings()
    return bool(s.smtp_host and s.smtp_from)


def target_recipients(db, account, user_id=None):
    """Use configured account recipients, the organisation default, then the initiating user."""
    saved = settings_for(db, account)
    if saved.recipients:
        return [str(r) for r in saved.recipients]
    from app.services.smtp import configuration
    org = configuration(db, account.tenant_id)
    if org and org.get("default_recipient"):
        return [org["default_recipient"]]
    if user_id is not None:
        from app.models.identity import User
        user = db.scalar(select(User).where(User.id == user_id, User.tenant_id == account.tenant_id,
            User.deleted_at.is_(None), User.is_active.is_(True)))
        if user:
            return [user.email]
    return []


def ensure_target_emails(db, account, user_id=None):
    settings = settings_for(db, account)
    if account.is_demo or account.low_balance_threshold is None:
        return settings
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == account.tenant_id,
        SystemSetting.key == f"account_monitoring:{account.id}"))
    if row and "repeat_notifications" in row.value and not settings.email_enabled:
        return settings
    recipients = target_recipients(db, account, user_id)
    if recipients and (not settings.email_enabled or not settings.recipients):
        settings = settings.model_copy(update={"email_enabled": True, "recipients": recipients})
        save_settings(db, account, settings, user_id)
    return settings
