"""Each verified run gets one warning, even when its balance has not changed."""
import uuid
from datetime import UTC, datetime
from decimal import Decimal
from unittest.mock import MagicMock

import pytest
from sqlalchemy import select

from app.automation import queue
from app.balances.service import check_low_balance, record_snapshot
from app.database.session import session_scope
from app.models.automation import AutomationJob, AutomationSettings
from app.models.banking import BankAccount
from app.services.account_mail import MailUpdate, save_mail
from app.services.monitoring import MonitoringSettings, save_settings
from app.workers.worker import run_pending_once
from tests.test_automation_first import _hdfc_manual_account


@pytest.mark.parametrize('paused', [False, True])
@pytest.mark.parametrize('advanced', [False, True])
def test_each_run_emails_same_low_balance_but_callbacks_and_retries_do_not_duplicate(client, owner, monkeypatch, advanced, paused):
    account = _hdfc_manual_account(client)
    transport = MagicMock()
    transport.__enter__.return_value = transport
    transport.send_message.return_value = {}
    monkeypatch.setattr('app.notifications.email.smtplib.SMTP', lambda *a, **kw: transport)
    with session_scope() as db:
        bank = db.get(BankAccount, uuid.UUID(account['id']))
        bank.low_balance_threshold = Decimal('100')
        settings = db.scalar(select(AutomationSettings).where(AutomationSettings.tenant_id == bank.tenant_id))
        if settings is None:
            db.add(AutomationSettings(tenant_id=bank.tenant_id, paused=paused))
        else:
            settings.paused = paused
        save_settings(db, bank, MonitoringSettings(email_enabled=True, repeat_notifications=True, advanced_alerts=advanced,
            recipients=['run-alert@example.com']), None)
        save_mail(db, bank, MailUpdate(host='smtp.example.com', sender='sender@example.com'), None)
        record_snapshot(db, account=bank, balance_type='available', amount=Decimal('80'), currency='INR',
                        as_of=datetime.now(UTC), source='provider')
        warnings = []
        for number in range(2):
            run, _ = queue.enqueue(db, tenant_id=bank.tenant_id, account_id=bank.id,
                job_type='open_bank_login', idempotency_key=f'verified-run:{number}')
            run.status = 'succeeded'
            warning = check_low_balance(db, bank, run_job_id=run.id)
            assert warning is not None
            warnings.append(warning.id)
            assert check_low_balance(db, bank, run_job_id=run.id).id == warning.id
            check_low_balance(db, bank)  # Parser/settings callback is not another bank run.
        assert warnings[0] != warnings[1]
        db.flush()
        assert len(db.scalars(select(AutomationJob).where(AutomationJob.job_type == 'balance_email')).all()) == 2
        assert db.scalar(select(AutomationJob.id).where(AutomationJob.job_type == 'threshold_email')) is None
    assert run_pending_once() == 2
    assert transport.send_message.call_count == 2
    for call in transport.send_message.call_args_list:
        assert call.kwargs['to_addrs'] == ['run-alert@example.com']
        assert 'below target' in call.args[0]['Subject']


@pytest.mark.parametrize('amount', ['100', '120'])
def test_run_does_not_queue_warning_when_target_is_met(client, owner, amount):
    account = _hdfc_manual_account(client)
    with session_scope() as db:
        bank = db.get(BankAccount, uuid.UUID(account['id']))
        bank.low_balance_threshold = Decimal('100')
        save_settings(db, bank, MonitoringSettings(email_enabled=True, repeat_notifications=True, recipients=['run-alert@example.com']), None)
        record_snapshot(db, account=bank, balance_type='available', amount=Decimal(amount), currency='INR',
                        as_of=datetime.now(UTC), source='provider')
        run, _ = queue.enqueue(db, tenant_id=bank.tenant_id, account_id=bank.id, job_type='open_bank_login')
        assert check_low_balance(db, bank, run_job_id=run.id) is None
        assert db.scalar(select(AutomationJob.id).where(AutomationJob.job_type == 'balance_email')) is None


def test_explicitly_reopening_a_waiting_run_gets_a_new_email_key(client, owner, monkeypatch):
    from app.core.config import get_settings
    account = _hdfc_manual_account(client)
    monkeypatch.setenv('BROWSER_AUTOMATION_ENABLED', 'true')
    get_settings.cache_clear()
    try:
        with session_scope() as db:
            bank = db.get(BankAccount, uuid.UUID(account['id']))
            bank.browser_profile_key = 'hdfc_bank'
            bank.low_balance_threshold = Decimal('100')
            save_settings(db, bank, MonitoringSettings(email_enabled=True, repeat_notifications=True, bank_login_method='qr',
                advanced_alerts=True, recipients=['run-alert@example.com']), None)
            record_snapshot(db, account=bank, balance_type='available', amount=Decimal('80'), currency='INR',
                            as_of=datetime.now(UTC), source='provider')
            run, _ = queue.enqueue(db, tenant_id=bank.tenant_id, account_id=bank.id,
                job_type='open_bank_login', payload={'profile_key': 'hdfc_bank', 'qr_login': True})
            run.status = 'awaiting_user'
            run_id = run.id
            first_mail = check_low_balance(db, bank, run_job_id=run_id).id
        response = client.post(f"/api/v1/accounts/{account['id']}/sync")
        assert response.status_code == 202, response.text
        assert response.json()['job_id'] == str(run_id)
        with session_scope() as db:
            bank = db.get(BankAccount, uuid.UUID(account['id']))
            assert db.get(AutomationJob, run_id).payload['balance_email_run_key']
            second = check_low_balance(db, bank, run_job_id=run_id)
            assert second.id != first_mail
            assert check_low_balance(db, bank, run_job_id=run_id).id == second.id
    finally:
        get_settings.cache_clear()


def test_target_alone_enables_email_and_uses_organisation_sender_and_default_recipient(client, owner, monkeypatch):
    account = _hdfc_manual_account(client)
    response = client.put('/api/v1/settings/email/smtp', json={
        'host': 'smtp.example.com', 'sender': 'sender@example.com', 'default_recipient': 'treasury@example.com'})
    assert response.status_code == 200, response.text
    transport = MagicMock()
    transport.__enter__.return_value = transport
    transport.send_message.return_value = {}
    monkeypatch.setattr('app.notifications.email.smtplib.SMTP', lambda *a, **kw: transport)
    with session_scope() as db:
        bank = db.get(BankAccount, uuid.UUID(account['id']))
        bank.low_balance_threshold = Decimal('100')
        # No account SMTP, recipients or email checkbox have been configured.
        record_snapshot(db, account=bank, balance_type='available', amount=Decimal('80'), currency='INR',
                        as_of=datetime.now(UTC), source='provider')
        run, _ = queue.enqueue(db, tenant_id=bank.tenant_id, account_id=bank.id, job_type='open_bank_login')
        run.status = 'succeeded'
        warning = check_low_balance(db, bank, run_job_id=run.id)
        assert warning.payload['target_alert_required'] is True
        # An account without saved preferences adopts the legacy target-recipient flow.
        # Explicitly turning email off is covered separately and must now be honoured.
        from app.services.monitoring import settings_for
        assert settings_for(db, bank).email_enabled is True
    assert run_pending_once() == 1
    assert transport.send_message.call_args.kwargs['to_addrs'] == ['treasury@example.com']


def test_saving_target_without_email_setup_uses_the_target_setter_email(client, owner):
    account = _hdfc_manual_account(client)
    response = client.put(f"/api/v1/accounts/{account['id']}/monitoring", json={
        'low_balance_threshold': '100', 'email_enabled': True, 'use_default_recipient': True, 'recipients': [], 'repeat_notifications': True})
    assert response.status_code == 200, response.text
    assert response.json()['email_enabled'] is True
    assert response.json()['recipients'] == [client.get('/api/v1/auth/me').json()['user']['email']]


def test_required_target_mail_reports_missing_sender_as_a_failure_not_a_success(client, owner, monkeypatch):
    from types import SimpleNamespace
    account = _hdfc_manual_account(client)
    monkeypatch.setattr('app.notifications.email.mail_settings', lambda *a: SimpleNamespace(smtp_host='', smtp_from=''))
    with session_scope() as db:
        bank = db.get(BankAccount, uuid.UUID(account['id']))
        bank.low_balance_threshold = Decimal('100')
        save_settings(db, bank, MonitoringSettings(email_enabled=True, repeat_notifications=True, recipients=['run-alert@example.com']), None)
        record_snapshot(db, account=bank, balance_type='available', amount=Decimal('80'), currency='INR',
                        as_of=datetime.now(UTC), source='provider')
        run, _ = queue.enqueue(db, tenant_id=bank.tenant_id, account_id=bank.id, job_type='open_bank_login')
        run.status = 'succeeded'
        warning_id = check_low_balance(db, bank, run_job_id=run.id).id
    assert run_pending_once() == 1
    with session_scope() as db:
        warning = db.get(AutomationJob, warning_id)
        assert warning.status == 'failed'
        assert warning.error_code == 'provider_not_configured'
        assert 'SMTP sender is missing' in warning.error_message
        assert not warning.result.get('email_sent')


def test_new_workspace_uses_platform_sender_without_customer_smtp_setup(client, owner, monkeypatch):
    from app.core.config import get_settings
    account = _hdfc_manual_account(client)
    for key, value in {'SMTP_HOST': '', 'SMTP_FROM': '', 'AUTH_SMTP_HOST': 'smtp.platform.example',
        'AUTH_SMTP_FROM': 'alerts@platform.example', 'AUTH_SMTP_USERNAME': 'platform',
        'AUTH_SMTP_PASSWORD': 'SYNTHETIC-SECRET'}.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    transport = MagicMock()
    transport.__enter__.return_value = transport
    transport.send_message.return_value = {}
    monkeypatch.setattr('app.notifications.email.smtplib.SMTP', lambda *a, **kw: transport)
    try:
        with session_scope() as db:
            bank = db.get(BankAccount, uuid.UUID(account['id']))
            bank.low_balance_threshold = Decimal('100')
            run, _ = queue.enqueue(db, tenant_id=bank.tenant_id, account_id=bank.id,
                job_type='open_bank_login', created_by=uuid.UUID(owner['user']['id']))
            run.status = 'succeeded'
            record_snapshot(db, account=bank, balance_type='available', amount=Decimal('80'), currency='INR',
                            as_of=datetime.now(UTC), source='provider', job_id=run.id)
            assert check_low_balance(db, bank, run_job_id=run.id) is not None
        assert run_pending_once() == 1
        assert transport.send_message.call_args.kwargs['to_addrs'] == ['owner@example.com']
        assert transport.send_message.call_args.args[0]['From'] == 'alerts@platform.example'
    finally:
        get_settings.cache_clear()
