"""Real PostgreSQL account lifecycle with mocked platform SMTP; no real mail or bank."""
from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.core.crypto import decrypt_json
from app.database.session import session_scope
from app.models.identity import AuthToken, Organization, User, UserSession
from app.models.automation import AutomationJob, AutomationSettings
from app.workers.worker import run_pending_once
from tests.conftest import PASSWORD
from tests.test_automation_first import _hdfc_manual_account

NEW_PASSWORD = 'NewSecurePassw0rd123!'


@pytest.fixture
def account_mail(monkeypatch):
    for key, value in {'AUTH_SMTP_HOST': 'smtp.example.com', 'AUTH_SMTP_FROM': 'accounts@example.com',
                       'AUTH_SMTP_USERNAME': 'platform', 'AUTH_SMTP_PASSWORD': 'TEST-ONLY-SECRET',
                       'PUBLIC_APP_URL': 'http://127.0.0.1:8000'}.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    transport = MagicMock()
    transport.__enter__.return_value = transport
    transport.send_message.return_value = {}
    monkeypatch.setattr('app.notifications.account_email.smtplib.SMTP', lambda *a, **kw: transport)
    yield transport
    get_settings.cache_clear()


def signup(client, email='customer@example.com'):
    return client.post('/api/v1/auth/register', json={'organisation': 'Customer Workspace', 'full_name': 'New Customer',
        'email': email, 'password': PASSWORD, 'reporting_currency': 'INR', 'timezone': 'Asia/Kolkata', 'country_code': 'IN'})


def link(email, purpose):
    with session_scope() as db:
        user = db.scalar(select(User).where(User.email == email))
        action = db.scalar(select(AuthToken).where(AuthToken.user_id == user.id, AuthToken.purpose == purpose)
                           .order_by(AuthToken.created_at.desc()).limit(1))
        job = db.scalar(select(AutomationJob).where(AutomationJob.tenant_id == user.tenant_id,
            AutomationJob.idempotency_key == f'account-email:{action.id}'))
        data = decrypt_json(job.payload['encrypted'], f'account-email:{user.tenant_id}')
        return data['token'], action.id, job.id, user.tenant_id


def test_registration_requires_email_proof_and_creates_an_isolated_empty_workspace(client, owner, account_mail):
    old_account = _hdfc_manual_account(client)
    response = signup(client)
    assert response.status_code == 202, response.text
    assert set(response.json()) == {'message'}
    login = client.post('/api/v1/auth/login', json={'email': 'customer@example.com', 'password': PASSWORD})
    assert login.status_code == 403 and login.json()['error']['code'] == 'email_verification_required'
    token, action_id, job_id, tenant = link('customer@example.com', 'verify_email')
    with session_scope() as db:
        assert db.get(AuthToken, action_id).token_hash != token
        assert token not in str(db.get(AutomationJob, job_id).payload)
        assert db.scalar(select(AutomationSettings).where(AutomationSettings.tenant_id == tenant)).master_enabled is False
    assert run_pending_once() == 1
    message = account_mail.send_message.call_args.args[0]
    assert '/verify-email#token=' in message.get_body(preferencelist=('plain',)).get_content()
    with session_scope() as db:
        assert 'encrypted' not in db.get(AutomationJob, job_id).payload
    assert client.post('/api/v1/auth/verify-email', json={'token': token}).status_code == 200
    assert client.post('/api/v1/auth/verify-email', json={'token': token}).status_code == 422
    login = client.post('/api/v1/auth/login', json={'email': 'customer@example.com', 'password': PASSWORD})
    assert login.status_code == 200
    assert login.json()['user']['email_verified_at'] is not None
    client.headers['Authorization'] = f"Bearer {login.json()['access_token']}"
    assert client.get('/api/v1/accounts').json() == []
    assert client.get(f"/api/v1/accounts/{old_account['id']}").status_code == 404
    me = client.get('/api/v1/auth/me').json()
    assert me['organisation']['name'] == 'Customer Workspace'
    assert me['user']['email'] == 'customer@example.com'
    assert me['tenant_id'] == str(tenant)


def test_reset_is_single_use_revokes_sessions_and_ignores_request_host(client, owner, account_mail):
    response = client.post('/api/v1/auth/forgot-password', json={'email': 'OWNER@example.com'}, headers={'Host': 'evil.example'})
    assert response.status_code == 202
    token, action_id, _, tenant = link('owner@example.com', 'reset_password')
    with session_scope() as db:
        settings = db.scalar(select(AutomationSettings).where(AutomationSettings.tenant_id == tenant))
        settings.paused = True
    assert run_pending_once() == 1  # Security email is independent of bank automation pause.
    message = account_mail.send_message.call_args.args[0]
    content = message.get_body(preferencelist=('plain',)).get_content()
    assert 'http://127.0.0.1:8000/reset-password#token=' in content and 'evil.example' not in content
    assert client.post('/api/v1/auth/reset-password', json={'token': token, 'password': NEW_PASSWORD}).status_code == 200
    with session_scope() as db:
        action = db.get(AuthToken, action_id)
        sessions = db.scalars(select(UserSession).where(UserSession.user_id == action.user_id)).all()
        assert sessions and all(s.revoked_at is not None for s in sessions)
        assert action.used_at is not None
    assert client.get('/api/v1/auth/me').status_code == 401
    assert client.post('/api/v1/auth/reset-password', json={'token': token, 'password': NEW_PASSWORD}).status_code == 422
    assert client.post('/api/v1/auth/login', json={'email': 'owner@example.com', 'password': PASSWORD}).status_code == 401
    assert client.post('/api/v1/auth/login', json={'email': 'owner@example.com', 'password': NEW_PASSWORD}).status_code == 200


def test_unknown_and_duplicate_email_responses_are_generic_and_resends_are_cooled_down(client, owner, account_mail):
    first = signup(client)
    duplicate = signup(client)
    assert first.status_code == duplicate.status_code == 202 and first.json() == duplicate.json()
    with session_scope() as db:
        assert len(db.scalars(select(Organization)).all()) == 2
        assert len(db.scalars(select(AuthToken)).all()) == 1
    known = client.post('/api/v1/auth/forgot-password', json={'email': 'owner@example.com'})
    unknown = client.post('/api/v1/auth/forgot-password', json={'email': 'missing@example.com'})
    assert known.json() == unknown.json() and known.status_code == unknown.status_code == 202
    client.post('/api/v1/auth/forgot-password', json={'email': 'owner@example.com'})
    with session_scope() as db:
        assert len(db.scalars(select(AuthToken).where(AuthToken.purpose == 'reset_password')).all()) == 1


def test_expired_wrong_purpose_and_weak_password_do_not_consume_valid_tokens(client, owner, account_mail):
    assert signup(client).status_code == 202
    verification, _, _, _ = link('customer@example.com', 'verify_email')
    assert client.post('/api/v1/auth/reset-password', json={'token': verification, 'password': NEW_PASSWORD}).status_code == 422
    assert client.post('/api/v1/auth/verify-email', json={'token': verification}).status_code == 200
    assert client.post('/api/v1/auth/forgot-password', json={'email': 'customer@example.com'}).status_code == 202
    token, action_id, _, _ = link('customer@example.com', 'reset_password')
    assert client.post('/api/v1/auth/reset-password', json={'token': token, 'password': 'alllowercase1'}).status_code == 422
    with session_scope() as db:
        action = db.get(AuthToken, action_id)
        assert action.used_at is None
        action.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    assert client.post('/api/v1/auth/reset-password', json={'token': token, 'password': NEW_PASSWORD}).status_code == 422


def test_disabled_registration_and_missing_platform_email_fail_clearly(client, owner, monkeypatch):
    monkeypatch.setenv('REGISTRATION_ENABLED', 'false')
    get_settings.cache_clear()
    assert signup(client).status_code == 403
    monkeypatch.setenv('REGISTRATION_ENABLED', 'true')
    monkeypatch.setenv('AUTH_SMTP_HOST', '')
    get_settings.cache_clear()
    assert signup(client).status_code == 503
    assert client.post('/api/v1/auth/forgot-password', json={'email': 'owner@example.com'}).status_code == 503
    get_settings.cache_clear()


def test_changing_email_invalidates_old_inbox_tokens_and_existing_sessions(client, owner, account_mail):
    assert client.post('/api/v1/auth/forgot-password', json={'email': 'owner@example.com'}).status_code == 202
    token, _, _, _ = link('owner@example.com', 'reset_password')
    me = client.get('/api/v1/auth/me').json()['user']
    response = client.patch(f"/api/v1/users/{me['id']}", json={'email': 'changed@example.com'})
    assert response.status_code == 200, response.text
    assert response.json()['email_verified_at'] is None
    assert client.get('/api/v1/auth/me').status_code == 401
    assert client.post('/api/v1/auth/reset-password', json={'token': token, 'password': NEW_PASSWORD}).status_code == 422
    assert client.post('/api/v1/auth/resend-verification', json={'email': 'changed@example.com'}).status_code == 202
    verification, _, _, _ = link('changed@example.com', 'verify_email')
    assert client.post('/api/v1/auth/verify-email', json={'token': verification}).status_code == 200


def test_deleted_workspace_cannot_be_activated_using_a_previously_valid_link(client, owner, account_mail):
    assert signup(client).status_code == 202
    token, _, _, tenant = link('customer@example.com', 'verify_email')
    with session_scope() as db:
        db.get(Organization, tenant).deleted_at = datetime.now(UTC)
    assert client.post('/api/v1/auth/verify-email', json={'token': token}).status_code == 422
