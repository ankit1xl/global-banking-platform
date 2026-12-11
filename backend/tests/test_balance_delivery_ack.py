"""SMTP acknowledgements survive a replay; disabling mail wins over a required flag."""

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.notifications.email import send_balance_email


def context():
    account = SimpleNamespace(
        id=uuid.uuid4(),
        is_demo=False,
        low_balance_threshold=Decimal("100"),
        currency="INR",
        nickname="Synthetic test account",
        account_number_masked="****1234",
    )
    balance = SimpleNamespace(
        id=uuid.uuid4(),
        is_demo=False,
        currency="INR",
        amount=Decimal("80"),
        balance_type="available",
        as_of=datetime.now(UTC),
    )
    job = SimpleNamespace(
        id=uuid.uuid4(),
        tenant_id=uuid.uuid4(),
        account_id=account.id,
        job_type="balance_email",
        payload={"balance_id": str(balance.id), "target_alert_required": True},
    )
    ctx = SimpleNamespace(db=MagicMock(), job=job, progress=MagicMock())
    return ctx, account, balance


def test_disabled_mail_is_not_bypassed_by_a_required_target_flag():
    ctx, account, _ = context()
    ctx.db.scalar.return_value = account
    with (
        patch("app.services.smtp.configuration", return_value=None),
        patch(
            "app.notifications.email.settings_for",
            return_value=SimpleNamespace(email_enabled=False),
        ),
        patch("app.notifications.email.smtplib.SMTP") as smtp,
    ):
        assert send_balance_email(ctx) == {"skipped": "Email alerts disabled"}
        smtp.assert_not_called()


def test_replaying_an_acknowledged_balance_delivery_does_not_send_again():
    ctx, account, balance = context()
    ctx.db.scalar.side_effect = [account, balance, account, balance]
    config = SimpleNamespace(email_enabled=True, recipients=["synthetic@example.com"])
    sender = SimpleNamespace(
        smtp_host="smtp.example.com",
        smtp_from="sender@example.com",
        smtp_port=587,
        smtp_security="starttls",
        smtp_username="",
        smtp_password="",
    )
    transport = MagicMock()
    transport.__enter__.return_value = transport
    transport.send_message.return_value = {}
    with (
        patch("app.services.smtp.configuration", return_value=None),
        patch("app.notifications.email.settings_for", return_value=config),
        patch("app.notifications.email.mail_settings", return_value=sender),
        patch("app.balances.service.fresh_alert_balance", return_value=balance),
        patch(
            "app.notifications.email.balance_html",
            return_value="<p>Synthetic preview</p>",
        ),
        patch("app.notifications.email.smtplib.SMTP", return_value=transport),
    ):
        assert send_balance_email(ctx)["email_sent"] is True
        assert ctx.job.payload["smtp_accepted"] == ["synthetic@example.com"]
        assert send_balance_email(ctx)["email_sent"] is True
    assert transport.send_message.call_count == 1
    ctx.db.commit.assert_called_once()
