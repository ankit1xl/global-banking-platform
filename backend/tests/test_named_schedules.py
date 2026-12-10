"""Real PostgreSQL persistence and queue execution; SMTP is mocked, never contacts a provider."""
import uuid
import smtplib
import ssl
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from unittest.mock import MagicMock

import pytest
from sqlalchemy import select

from app.balances.service import record_snapshot
from app.core.crypto import decrypt_json
from app.database.session import session_scope
from app.models.banking import BankAccount
from app.models.schedules import BalanceAlert, Schedule
from app.models.system import SystemSetting
from app.services.schedules import ScheduleInput, next_run, tick
from app.services.balance_alerts import evaluate
from app.workers.worker import run_pending_once
from tests.test_automation_first import _hdfc_manual_account
from tests.conftest import PASSWORD


def schedule(account, **changes):
    return {"name": "India morning", "account_ids": [account['id']], "country": "IN", "timezone": "Asia/Kolkata",
        "frequency": "daily", "start_date": "2026-01-01", "start_time": "08:00", "enabled": True, **changes}


def smtp_settings(client):
    return client.put('/api/v1/settings/email/smtp', json={"host": "smtp.example.com", "sender": "treasury@example.com",
        "username": "treasury", "password": "SECRET_TEST_APP_PASSWORD", "security": "starttls", "port": 587})


@pytest.mark.parametrize('failure,expected', [
    (smtplib.SMTPAuthenticationError(535, b'SECRET_PROVIDER_RESPONSE'), 'authentication rejected (code 535)'),
    (PermissionError(13, 'SECRET_PROVIDER_RESPONSE'), 'network connection failed (OS code 13)'),
    (ssl.SSLError('SECRET_PROVIDER_RESPONSE'), 'TLS handshake failed'),
])
def test_smtp_failures_are_actionable_without_exposing_provider_responses(monkeypatch, failure, expected):
    from app.services import smtp
    from app.integrations.base.adapter import ProviderError
    monkeypatch.setattr(smtp, 'configuration', lambda *_: {'enabled': True, 'host': 'smtp.example.com',
        'port': 587, 'security': 'starttls', 'username': 'private-user', 'password': 'private-password'})
    monkeypatch.setattr(smtp.smtplib, 'SMTP', MagicMock(side_effect=failure))
    with pytest.raises(ProviderError) as caught:
        smtp.submit(None, uuid.uuid4())
    assert expected in str(caught.value)
    assert 'SECRET_PROVIDER_RESPONSE' not in str(caught.value)
    assert 'private-password' not in str(caught.value)


def test_country_catalogue_and_schedule_crud(client, owner):
    account = _hdfc_manual_account(client)
    options = client.get('/api/v1/schedule-options')
    assert options.status_code == 200
    countries = options.json()['countries']
    assert len(countries) > 150
    assert any(c['code'] == 'IN' and 'Asia/Kolkata' in c['timezones'] for c in countries)
    body = schedule(account)
    created = client.post('/api/v1/schedules/automation', json=body)
    assert created.status_code == 201, created.text
    sid = created.json()['id']
    edited = client.put(f'/api/v1/schedules/automation/{sid}', json={**body, 'name': 'Evening', 'start_time': '19:00'})
    assert edited.status_code == 200, edited.text
    assert edited.json()['name'] == 'Evening'
    with session_scope() as db:
        stored = db.get(Schedule, uuid.UUID(sid))
        assert stored.configuration['timezone'] == 'Asia/Kolkata'
        assert stored.next_run_at is not None
    # A fresh DB session sees the persisted schedule, not a process-local scheduler entry.
    assert client.get('/api/v1/schedules/automation').json()[0]['id'] == sid
    assert client.post('/api/v1/schedules/automation', json=schedule(account, account_ids=[str(uuid.uuid4())])).status_code == 422
    assert client.post('/api/v1/schedules/automation', json=schedule(account, timezone='Invalid/Zone')).status_code == 422


@pytest.mark.parametrize('zone,after,expected', [
    ('Asia/Kolkata', '2026-12-10T00:00:00+00:00', '2026-12-10T02:30:00+00:00'),
    ('Europe/London', '2026-03-28T12:00:00+00:00', '2026-03-29T07:00:00+00:00'),
    ('America/New_York', '2026-03-07T14:00:00+00:00', '2026-03-08T12:00:00+00:00'),
    ('America/New_York', '2026-10-31T14:00:00+00:00', '2026-11-01T13:00:00+00:00'),
])
def test_timezone_dst(zone, after, expected):
    c = ScheduleInput.model_validate(schedule({'id': str(uuid.uuid4())}, timezone=zone))
    assert next_run(c, datetime.fromisoformat(after)) == datetime.fromisoformat(expected)


def test_dst_nonexistent_time_is_skipped():
    c = ScheduleInput.model_validate(schedule({'id': str(uuid.uuid4())}, timezone='America/New_York', start_time='02:30'))
    assert next_run(c, datetime(2026, 3, 8, 6, tzinfo=UTC)) == datetime(2026, 3, 9, 6, 30, tzinfo=UTC)


def test_dst_repeated_wall_time_runs_once():
    c = ScheduleInput.model_validate(schedule({'id': str(uuid.uuid4())}, timezone='America/New_York', start_time='01:30'))
    assert next_run(c, datetime(2026, 11, 1, 5, 31, tzinfo=UTC)) == datetime(2026, 11, 2, 6, 30, tzinfo=UTC)


def test_stale_unverified_balance_cannot_trigger_legacy_financial_email(client, owner):
    from app.balances.service import check_low_balance
    from app.models.automation import AutomationJob
    account = _hdfc_manual_account(client)
    assert client.put(f"/api/v1/accounts/{account['id']}/monitoring", json={'email_enabled': True,
        'recipients': ['treasury@example.com'], 'low_balance_threshold': '1000'}).status_code == 200
    with session_scope() as db:
        a = db.get(BankAccount, uuid.UUID(account['id']))
        record_snapshot(db, account=a, balance_type='available', amount=Decimal('10'), currency=a.currency,
            as_of=datetime.now(UTC) - timedelta(days=3), source='provider')
        check_low_balance(db, a)
        assert db.scalar(select(AutomationJob.id).where(AutomationJob.job_type == 'balance_email')) is None
        record_snapshot(db, account=a, balance_type='available', amount=Decimal('10'), currency=a.currency,
            as_of=datetime.now(UTC), source='provider', verification_status='unverified')
        check_low_balance(db, a)
        assert db.scalar(select(AutomationJob.id).where(AutomationJob.job_type == 'balance_email')) is None


def test_smtp_secret_validation_test_and_failure(client, owner, monkeypatch):
    assert smtp_settings(client).status_code == 200
    public = client.get('/api/v1/settings/email/smtp')
    assert public.json()['password_saved'] is True
    assert 'SECRET_TEST_APP_PASSWORD' not in public.text
    with session_scope() as db:
        stored = db.scalar(select(SystemSetting).where(SystemSetting.key == 'smtp'))
        assert 'SECRET_TEST_APP_PASSWORD' not in str(stored.value)
    assert client.put('/api/v1/settings/email/smtp', json={'host': 'bad\r\nhost', 'sender': 'bad'}).status_code == 422
    transport = MagicMock()
    transport.return_value.__enter__.return_value.send_message.return_value = {}
    monkeypatch.setattr('app.services.smtp.smtplib.SMTP', transport)
    assert client.post('/api/v1/settings/email/smtp/test').status_code == 200
    response = client.post('/api/v1/settings/email/smtp/send-test', json={'recipient': 'test@example.com'})
    assert response.status_code == 202
    run_pending_once(10)
    history = client.get('/api/v1/settings/email/history').json()
    assert history[0]['result']['email_sent'] is True
    transport.side_effect = OSError('provider unavailable')
    assert client.post('/api/v1/settings/email/smtp/send-test', json={'recipient': 'test@example.com'}).status_code == 202
    run_pending_once(10)
    history = client.get('/api/v1/settings/email/history').json()
    assert history[0]['status'] == 'retry_scheduled'
    assert not history[0]['result'].get('email_sent')


def test_report_schedule_delivery_and_persistent_tick(client, owner, monkeypatch):
    account = _hdfc_manual_account(client)
    smtp_settings(client)
    transport = MagicMock()
    transport.return_value.__enter__.return_value.send_message.return_value = {}
    monkeypatch.setattr('app.services.smtp.smtplib.SMTP', transport)
    r = client.post('/api/v1/schedules/report', json=schedule(account, recipients=['finance@example.com'], report_type='balances'))
    assert r.status_code == 201, r.text
    sid = r.json()['id']
    with session_scope() as db:
        s = db.get(Schedule, uuid.UUID(sid))
        s.next_run_at = datetime.now(UTC) - timedelta(seconds=60)
        db.flush()
        tick(db, datetime.now(UTC))
        tick(db, datetime.now(UTC))
    run_pending_once(20)
    rows = client.get(f'/api/v1/schedules/report/{sid}/history').json()
    assert len(rows) == 1
    assert rows[0]['status'] == 'succeeded', rows
    assert rows[0]['result']['email_sent'] is True
    assert client.get(f"/api/v1/reports/{rows[0]['result']['report_id']}/download").status_code == 200


def test_report_partial_acceptance_retries_only_refused_recipients(client, owner, monkeypatch):
    from app.models.automation import AutomationJob
    account = _hdfc_manual_account(client)
    smtp_settings(client)
    transport = MagicMock()
    connection = transport.return_value.__enter__.return_value
    connection.send_message.side_effect = [{'second@example.com': (450, b'Try later')}, {}]
    monkeypatch.setattr('app.services.smtp.smtplib.SMTP', transport)
    r = client.post('/api/v1/schedules/report', json=schedule(account, recipients=['first@example.com', 'second@example.com'], report_type='balances'))
    sid = r.json()['id']
    assert client.post(f'/api/v1/schedules/report/{sid}/run').status_code == 202
    run_pending_once(10)
    with session_scope() as db:
        job = db.scalar(select(AutomationJob).where(AutomationJob.job_type == 'email_report'))
        assert job.status == 'retry_scheduled'
        assert job.payload['smtp_accepted'] == ['first@example.com']
        report_id = job.payload['report_id']
        job.run_after = datetime.now(UTC) - timedelta(seconds=1)
    run_pending_once(10)
    history = client.get(f'/api/v1/schedules/report/{sid}/history').json()
    assert history[0]['result']['email_sent'] is True
    assert history[0]['result']['report_id'] == report_id
    assert connection.send_message.call_args_list[1].kwargs['to_addrs'] == ['second@example.com']


def test_account_edit_preserves_id_and_history(client, owner):
    account = _hdfc_manual_account(client)
    aid = account['id']
    with session_scope() as db:
        a = db.get(BankAccount, uuid.UUID(aid))
        record_snapshot(db, account=a, balance_type='available', amount=Decimal('500'), currency=a.currency,
            as_of=datetime.now(UTC), source='provider')
    response = client.patch(f'/api/v1/accounts/{aid}', json={'nickname': 'Renamed account', 'notes': 'Demo review'})
    assert response.status_code == 200, response.text
    assert response.json()['id'] == aid
    assert response.json()['balances']['available']['amount'] == '500.00'
    assert client.patch(f'/api/v1/accounts/{aid}', json={'currency': 'GBP'}).status_code == 422


def test_alert_transition_dedup_stale_and_recovery(client, owner):
    account = _hdfc_manual_account(client)
    aid = uuid.UUID(account['id'])
    cfg = {'advanced_alerts': True, 'email_enabled': True, 'recipients': ['finance@example.com'],
        'low_balance_threshold': '1000', 'stale_after_hours': 24, 'alert_on_stale': True}
    assert client.put(f'/api/v1/accounts/{aid}/monitoring', json=cfg).status_code == 200
    now = datetime.now(UTC)
    with session_scope() as db:
        a = db.get(BankAccount, aid)
        record_snapshot(db, account=a, balance_type='available', amount=Decimal('800'), currency=a.currency,
            as_of=now, source='provider')
        evaluate(db, a, now + timedelta(seconds=1))
        evaluate(db, a, now + timedelta(seconds=2))
        db.flush()
        assert len(list(db.scalars(select(BalanceAlert).where(BalanceAlert.alert_type == 'below_target')))) == 1
        record_snapshot(db, account=a, balance_type='available', amount=Decimal('1200'), currency=a.currency,
            as_of=now + timedelta(seconds=3), source='provider')
        evaluate(db, a, now + timedelta(seconds=4))
        db.flush()
        assert db.scalar(select(BalanceAlert).where(BalanceAlert.alert_type == 'below_target')).resolved_at is not None
        assert db.scalar(select(BalanceAlert).where(BalanceAlert.alert_type == 'recovery')) is not None
        evaluate(db, a, now + timedelta(days=2))
        db.flush()
        stale = db.scalar(select(BalanceAlert).where(BalanceAlert.alert_type == 'stale', BalanceAlert.resolved_at.is_(None)))
        assert stale is not None
        assert stale.amount is None


def test_threshold_and_recovery_email_use_real_queue_acknowledgements(client, owner, monkeypatch):
    from app.models.automation import AutomationJob
    account = _hdfc_manual_account(client)
    aid = uuid.UUID(account['id'])
    smtp_settings(client)
    transport = MagicMock()
    transport.return_value.__enter__.return_value.send_message.return_value = {}
    monkeypatch.setattr('app.services.smtp.smtplib.SMTP', transport)
    assert client.put(f'/api/v1/accounts/{aid}/monitoring', json={'advanced_alerts': True, 'email_enabled': True,
        'recipients': ['finance@example.com'], 'low_balance_threshold': '1000'}).status_code == 200
    for amount in ('800', '1200'):
        with session_scope() as db:
            a = db.get(BankAccount, aid)
            record_snapshot(db, account=a, balance_type='available', amount=Decimal(amount), currency=a.currency,
                as_of=datetime.now(UTC), source='provider')
            evaluate(db, a)
        run_pending_once(10)
    with session_scope() as db:
        alerts = list(db.scalars(select(BalanceAlert).where(BalanceAlert.account_id == aid)))
        assert {a.alert_type for a in alerts} == {'below_target', 'recovery'}
        for alert in alerts:
            job = db.get(AutomationJob, alert.email_job_id)
            assert job.status == 'succeeded', job.error_message
            assert job.result['email_sent'] is True
            assert job.payload['smtp_accepted'] == ['finance@example.com']
    assert transport.return_value.__enter__.return_value.send_message.call_count == 2


def test_invitation_single_use_and_rbac(client, owner):
    r = client.post('/api/v1/users/invite', json={'full_name': 'Finance Viewer', 'email': 'invited@example.com', 'role': 'viewer'})
    assert r.status_code == 202, r.text
    with session_scope() as db:
        from app.models.automation import AutomationJob
        job = db.scalar(select(AutomationJob).where(AutomationJob.job_type == 'invitation_email'))
        token = decrypt_json(job.payload['encrypted'], f'invite:{job.tenant_id}')['token']
    response = client.post('/api/v1/users/invitation/accept', json={'token': token, 'password': PASSWORD})
    assert response.status_code == 200, response.text
    assert client.post('/api/v1/users/invitation/accept', json={'token': token, 'password': PASSWORD}).status_code == 422
    login = client.post('/api/v1/auth/login', json={'email': 'invited@example.com', 'password': PASSWORD})
    assert login.status_code == 200
    client.headers['Authorization'] = f"Bearer {login.json()['access_token']}"
    assert client.get('/api/v1/settings/email/smtp').status_code == 403
    assert client.post('/api/v1/users/invite', json={'full_name': 'Bad Invite', 'email': 'other@example.com'}).status_code == 403
    assert client.post('/api/v1/schedules/automation', json=schedule({'id': str(uuid.uuid4())})).status_code == 403


def test_account_grants_filter_reads_and_reports(client, owner):
    first = _hdfc_manual_account(client)
    second = _hdfc_manual_account(client, number="50100987654321")
    created = client.post('/api/v1/users', json={'full_name': 'Restricted analyst', 'email': 'restricted@example.com', 'password': PASSWORD, 'role': 'analyst'})
    assert created.status_code == 201
    uid = created.json()['id']
    update = client.patch(f'/api/v1/users/{uid}', json={'account_ids': [first['id']]})
    assert update.status_code == 200, update.text
    login = client.post('/api/v1/auth/login', json={'email': 'restricted@example.com', 'password': PASSWORD})
    client.headers['Authorization'] = f"Bearer {login.json()['access_token']}"
    accounts = client.get('/api/v1/accounts')
    assert accounts.status_code == 200, accounts.text
    assert [a['id'] for a in accounts.json()] == [first['id']]
    assert client.get(f"/api/v1/accounts/{second['id']}").status_code == 404
    report = client.post('/api/v1/reports', json={'report_type': 'balances', 'file_format': 'csv'})
    assert report.status_code == 201, report.text
    content = client.get(f"/api/v1/reports/{report.json()['id']}/download")
    assert content.status_code == 200, content.text
    assert client.get('/api/v1/reports').json()['total'] == 1
    assert client.get('/api/v1/settings/email/smtp').status_code == 403


def test_tenant_isolation_for_schedules_and_smtp(client, owner):
    from app.models.identity import Organization
    account = _hdfc_manual_account(client)
    created = client.post('/api/v1/schedules/report', json=schedule(account, recipients=['test@example.com']))
    sid = created.json()['id']
    with session_scope() as db:
        other = Organization(name='Other tenant', slug='other-tenant', timezone='UTC')
        db.add(other)
        db.flush()
        s = db.get(Schedule, uuid.UUID(sid))
        s.tenant_id = other.id
    assert client.get('/api/v1/schedules/report').json() == []
    assert client.get(f'/api/v1/schedules/report/{sid}/history').status_code == 404
    assert client.post(f'/api/v1/schedules/report/{sid}/run').status_code == 404


def test_blank_bic_is_optional_and_normalised():
    from app.schemas.requests import InstitutionCreate
    for value in ('', '   ', None):
        assert InstitutionCreate(name='New Bank', country_code='IN', bic=value).bic is None
    assert InstitutionCreate(name='New Bank', country_code='IN', bic=' hdfcinbb ').bic == 'HDFCINBB'


def test_schedule_delete_preserves_account(client, owner):
    account = _hdfc_manual_account(client)
    response = client.post('/api/v1/schedules/automation', json=schedule(account, enabled=False))
    assert response.status_code == 201, response.text
    sid = response.json()['id']
    assert client.delete(f'/api/v1/schedules/automation/{sid}').status_code == 200
    assert client.get('/api/v1/schedules/automation').json() == []
    assert client.get(f"/api/v1/accounts/{account['id']}").status_code == 200


def test_manual_schedule_uses_existing_manual_sync_even_when_stopped(client, owner, monkeypatch):
    from app.automation import service
    from app.models.automation import AutomationJob
    account = _hdfc_manual_account(client)
    sid = client.post('/api/v1/schedules/automation', json=schedule(account, enabled=False)).json()['id']
    calls = []
    def sync(db, tenant_id, user_id, account_id):
        from app.automation import queue
        calls.append(account_id)
        job, created = queue.enqueue(db, tenant_id=tenant_id, account_id=account_id,
            job_type='open_bank_login', trigger='manual', payload={},
            idempotency_key=f'test-manual:{account_id}', created_by=user_id)
        return {'job_id': str(job.id), 'created': created, 'status': job.status}
    monkeypatch.setattr(service, 'sync_account_now', sync)
    response = client.post(f'/api/v1/schedules/automation/{sid}/run')
    assert response.status_code == 202, response.text
    assert calls == [uuid.UUID(account['id'])]
    with session_scope() as db:
        job = db.get(AutomationJob, uuid.UUID(response.json()['job_ids'][0]))
        assert job.payload['schedule_id'] == sid
        assert job.idempotency_key.startswith(f'named:{sid}:')
