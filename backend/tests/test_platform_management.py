"""Platform separation, lifecycle and enforced subscriptions against real PostgreSQL."""
from datetime import UTC, datetime, timedelta
import uuid

import pytest

from app.database.session import session_scope
from app.models import AutomationJob, Organization, PlatformSetting, User
from app.services.seed import bootstrap_tenant, system_role
from app.core.security import hash_password
from tests.conftest import PASSWORD
from tests.test_saas_account_access import account_mail as platform_account_mail

account_mail = platform_account_mail


@pytest.fixture
def admin(client, owner):
    with session_scope() as db:
        u = db.get(User, uuid.UUID(owner["user"]["id"]))
        u.is_platform_admin = True
    return owner


@pytest.fixture
def other(client, admin):
    with session_scope() as db:
        org = Organization(name="Other Customer", slug="other-customer", timezone="Asia/Kolkata", reporting_currency="INR")
        db.add(org)
        db.flush()
        bootstrap_tenant(db, org.id)
        user = User(tenant_id=org.id, email="other@example.com", full_name="Other Owner", password_hash=hash_password(PASSWORD),
                    role_id=system_role(db, "owner").id, email_verified_at=datetime.now(UTC))
        db.add(user)
        db.flush()
        return {"tenant_id": str(org.id), "user_id": str(user.id)}


def test_normal_owner_cannot_reach_platform_or_grant_flag(client, owner):
    assert client.get('/api/v1/platform/overview').status_code == 403
    assert client.get('/api/v1/platform/settings').status_code == 403
    assert client.post('/api/v1/platform/plans', json={"code": "rogue", "name": "Rogue"}).status_code == 403
    assert client.patch(f'/api/v1/users/{owner["user"]["id"]}', json={"is_platform_admin": True}).status_code == 422
    assert client.get('/api/v1/subscription').status_code == 200


def test_platform_container_is_not_a_customer_organisation(client, admin, other):
    with session_scope() as db:
        internal = Organization(name="Platform Administration", slug="platform-administration", timezone="UTC", reporting_currency="INR")
        db.add(internal)
        db.flush()
        internal_id = internal.id
    listed = client.get('/api/v1/platform/tenants').json()
    assert listed['total'] == 2
    assert str(internal_id) not in {t['id'] for t in listed['items']}
    assert client.get('/api/v1/platform/overview').json()['tenants'] == 2
    assert client.get(f'/api/v1/platform/tenants/{internal_id}').status_code == 404
    assert client.get('/api/v1/subscription').status_code == 403


def test_platform_data_is_explicitly_tenant_scoped_and_secrets_absent(client, admin, other):
    assert client.get('/api/v1/accounts').status_code == 403
    assert client.get('/api/v1/users').status_code == 403
    assert client.get('/api/v1/auth/me').status_code == 200
    overview = client.get('/api/v1/platform/overview')
    assert overview.status_code == 200
    assert overview.json()['tenants'] == 2
    rows = client.get(f'/api/v1/platform/tenants/{other["tenant_id"]}/data/users').json()
    assert rows['total'] == 1
    assert rows['items'][0]['id'] == other['user_id']
    assert 'password_hash' not in str(rows)
    home = client.get('/api/v1/auth/me').json()['tenant_id']
    assert client.patch(f'/api/v1/platform/tenants/{home}/users/{other["user_id"]}', json={"full_name": "Wrong"}).status_code == 404
    assert client.get(f'/api/v1/platform/tenants/{home}/statements/{uuid.uuid4()}/file').status_code == 404
    assert client.get('/api/v1/platform/audit').json()['total'] > 0


def test_suspend_revokes_access_and_cancels_jobs_and_can_restore(client, admin, other):
    signed = client.post('/api/v1/auth/login', json={"email": "other@example.com", "password": PASSWORD}).json()
    with session_scope() as db:
        job = AutomationJob(tenant_id=uuid.UUID(other['tenant_id']), job_type="daily_report", status="queued", trigger="manual",
                            payload={}, result={}, run_after=datetime.now(UTC))
        db.add(job)
        db.flush()
        job_id = job.id
    url = f'/api/v1/platform/tenants/{other["tenant_id"]}'
    assert client.patch(url, json={"status": "suspended", "reason": "Customer requested pause"}).status_code == 200
    headers = {"Authorization": f'Bearer {signed["access_token"]}'}
    assert client.get('/api/v1/auth/me', headers=headers).status_code in (401, 403)
    assert client.post('/api/v1/auth/login', json={"email": "other@example.com", "password": PASSWORD}).status_code == 403
    with session_scope() as db:
        assert db.get(AutomationJob, job_id).status == 'cancelled'
    assert client.patch(url, json={"status": "active", "reason": "Resume approved"}).status_code == 200
    assert client.post('/api/v1/auth/login', json={"email": "other@example.com", "password": PASSWORD}).status_code == 200
    home = client.get('/api/v1/auth/me').json()['tenant_id']
    assert client.patch(f'/api/v1/platform/tenants/{home}', json={"status": "archived", "reason": "Unsafe removal"}).status_code == 409


def test_subscription_limits_expiry_and_worker_claim(client, admin, other):
    from app.automation.queue import claim, enqueue
    from app.services.tenancy import capacity
    from app.core.errors import Forbidden
    plan = client.post('/api/v1/platform/plans', json={"code": "single", "name": "Single seat", "user_limit": 1, "bank_limit": 0}).json()
    url = f'/api/v1/platform/tenants/{other["tenant_id"]}/subscription'
    assert client.put(url, json={"plan_id": plan['id'], "status": "active", "reason": "Assign plan"}).status_code == 200
    with session_scope() as db:
        with pytest.raises(Forbidden, match="limit"):
            capacity(db, uuid.UUID(other['tenant_id']), 'users')
        with pytest.raises(Forbidden, match="limit"):
            capacity(db, uuid.UUID(other['tenant_id']), 'banks')
    assert client.put(url, json={"plan_id": plan['id'], "status": "active", "expires_at": (datetime.now(UTC)-timedelta(days=1)).isoformat(), "reason": "Subscription expired"}).status_code == 200
    signed = client.post('/api/v1/auth/login', json={"email": "other@example.com", "password": PASSWORD}).json()
    headers = {"Authorization": f'Bearer {signed["access_token"]}'}
    assert client.get('/api/v1/subscription', headers=headers).status_code == 200
    assert client.get('/api/v1/accounts', headers=headers).status_code == 403
    with session_scope() as db:
        job, _ = enqueue(db, tenant_id=uuid.UUID(other['tenant_id']), job_type='daily_report')
        db.flush()
        assert job.id not in claim(db, 'test-worker', 100)


@pytest.mark.usefixtures("account_mail")
def test_signup_settings_and_platform_smtp_writeonly(client, admin):
    plans = client.get('/api/v1/platform/plans').json()
    r = client.put('/api/v1/platform/settings', json={"brand_name": "Demo Treasury", "support_email": "support@example.com", "registration_enabled": False, "default_plan_id": plans[0]['id']})
    assert r.status_code == 200
    assert client.get('/api/v1/auth/setup-status').json()['registration_enabled'] is False
    from tests.test_saas_account_access import signup
    assert signup(client).status_code == 403
    cfg = {"host": "smtp.example.com", "port": 587, "security": "starttls", "username": "platform", "password": "WRITE-ONLY-SECRET", "sender": "accounts@example.com"}
    r = client.put('/api/v1/platform/smtp', json=cfg)
    assert r.status_code == 200
    assert r.json()['password_saved'] is True
    assert 'WRITE-ONLY-SECRET' not in client.get('/api/v1/platform/settings').text
    assert 'WRITE-ONLY-SECRET' not in client.get('/api/v1/platform/audit').text
    with session_scope() as db:
        assert 'WRITE-ONLY-SECRET' not in str(db.get(PlatformSetting, 'smtp').value)
    cfg.pop('password')
    assert client.put('/api/v1/platform/smtp', json=cfg).status_code == 200
    cfg['host'] = 'changed.example.com'
    assert client.put('/api/v1/platform/smtp', json=cfg).status_code == 422


@pytest.mark.usefixtures("account_mail")
def test_admin_can_create_real_workspace_and_owner_without_platform_flag(client, admin):
    from tests.test_saas_account_access import link
    r = client.post('/api/v1/platform/tenants', json={"organisation": "New Workspace", "full_name": "New Owner", "email": "new-owner@example.com",
        "password": PASSWORD, "reporting_currency": "INR", "timezone": "Asia/Kolkata"})
    assert r.status_code == 201, r.text
    tenant_id = r.json()['id']
    assert r.json()['usage']['banks'] == 0
    users = client.get(f'/api/v1/platform/tenants/{tenant_id}/data/users').json()['items']
    assert len(users) == 1 and users[0]['is_platform_admin'] is False
    assert client.post('/api/v1/auth/login', json={"email": "new-owner@example.com", "password": PASSWORD}).status_code == 403
    raw, *_ = link('new-owner@example.com', 'verify_email')
    assert client.post('/api/v1/auth/verify-email', json={"token": raw}).status_code == 200
    signed = client.post('/api/v1/auth/login', json={"email": "new-owner@example.com", "password": PASSWORD})
    assert signed.status_code == 200
    headers = {"Authorization": f'Bearer {signed.json()["access_token"]}'}
    assert client.get('/api/v1/platform/overview', headers=headers).status_code == 403


def test_last_owner_and_platform_admin_are_protected(client, admin, other):
    url = f'/api/v1/platform/tenants/{other["tenant_id"]}/users/{other["user_id"]}'
    assert client.patch(url, json={"is_active": False}).status_code == 409
    assert client.patch(url, json={"role": "viewer"}).status_code == 409
    home = client.get('/api/v1/auth/me').json()['tenant_id']
    assert client.patch(f'/api/v1/platform/tenants/{home}/users/{admin["user"]["id"]}', json={"is_active": False}).status_code == 403


@pytest.mark.usefixtures("account_mail")
def test_platform_user_creation_and_job_cancel_cannot_cross_tenants(client, admin, other):
    from app.automation.queue import enqueue
    url = f'/api/v1/platform/tenants/{other["tenant_id"]}'
    body = {"email": "analyst@example.com", "full_name": "New Analyst", "password": PASSWORD, "role": "analyst"}
    assert client.post(f'{url}/users', json={**body, "is_platform_admin": True}).status_code == 422
    created = client.post(f'{url}/users', json=body)
    assert created.status_code == 201, created.text
    assert created.json()['is_platform_admin'] is False
    assert created.json()['email_verified_at'] is None
    assert PASSWORD not in client.get('/api/v1/platform/audit').text
    with session_scope() as db:
        j, _ = enqueue(db, tenant_id=uuid.UUID(other['tenant_id']), job_type='daily_report')
        job_id = j.id
    home = client.get('/api/v1/auth/me').json()['tenant_id']
    assert client.post(f'/api/v1/platform/tenants/{home}/jobs/{job_id}/cancel').status_code == 404
    assert client.post(f'{url}/jobs/{job_id}/cancel').status_code == 200
    with session_scope() as db:
        assert db.get(AutomationJob, job_id).status == 'cancelled'
