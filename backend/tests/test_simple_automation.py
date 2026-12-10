"""Safe schedule setup and real-data installation checks; no live bank or SMTP calls."""
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, func

from app.core.config import get_settings
from app.database.session import session_scope
from app.models.automation import AutomationJob, AutomationSettings
from app.models.banking import BankAccount, BankProvider
from app.models.identity import Organization
from app.models.schedules import Schedule
from app.models.system import SystemSetting
from app.scheduler.scheduler import tick
from tests.test_automation_first import _hdfc_manual_account


def test_saving_schedule_defaults_to_stopped_and_never_enqueues_work(client, owner):
    account = _hdfc_manual_account(client)
    body = {'name': 'Morning check', 'account_ids': [account['id']], 'country': 'IN', 'timezone': 'Asia/Kolkata',
        'frequency': 'daily', 'start_date': '2026-01-01', 'start_time': '08:00', 'weekdays': []}
    response = client.post('/api/v1/schedules/automation', json=body)
    assert response.status_code == 201, response.text
    assert response.json()['enabled'] is False
    with session_scope() as db:
        assert db.scalar(select(func.count(AutomationJob.id))) == 0
        assert db.get(Schedule, uuid.UUID(response.json()['id'])).enabled is False


def test_simple_mode_never_runs_legacy_schedules_while_configuring(client, owner, monkeypatch):
    from tests.test_scheduled_observation import setup_account
    monkeypatch.setenv('BROWSER_AUTOMATION_ENABLED', 'true')
    get_settings.cache_clear()
    try:
        account = setup_account(client, own_schedule=True)
        with session_scope() as db:
            a = db.get(BankAccount, uuid.UUID(account['id']))
            db.add(SystemSetting(tenant_id=a.tenant_id, key='automation_mode', value={'named_only': True}))
            settings = db.scalar(select(AutomationSettings))
            settings.master_enabled = True
            settings.next_run_at = datetime.now(UTC) - timedelta(minutes=1)
        tick()
        tick()
        with session_scope() as db:
            assert db.scalar(select(func.count(AutomationJob.id))) == 0
        view = client.get(f"/api/v1/accounts/{account['id']}").json()['automation']
        assert view['next_sync_at'] is None
    finally:
        get_settings.cache_clear()


def test_disabled_demo_mode_hides_old_demo_data_even_when_requested(client, owner, monkeypatch):
    from app.automation.queue import enqueue
    from app.reports.service import generate_report
    account = _hdfc_manual_account(client)
    assert client.post('/api/v1/settings/demo/seed').status_code == 200
    with session_scope() as db:
        demo = db.scalar(select(BankAccount).where(BankAccount.is_demo.is_(True)))
        report = generate_report(db, tenant_id=demo.tenant_id, report_type='balances', file_format='csv', params={}, user_id=None)
        assert report.contains_demo_data
        job, _ = enqueue(db, tenant_id=demo.tenant_id, job_type='collect_account', account_id=demo.id)
        job.status = 'succeeded'
        report_job, _ = enqueue(db, tenant_id=demo.tenant_id, job_type='daily_report')
        report_job.status, report_job.result = 'succeeded', {'report_id': str(report.id)}
    with monkeypatch.context() as env:
        env.setenv('ALLOW_DEMO', 'false')
        get_settings.cache_clear()
        try:
            summary = client.get('/api/v1/analytics/summary?include_demo=true')
            assert summary.status_code == 200, summary.text
            assert summary.json()['demo_accounts'] == 0
            assert summary.json()['total_accounts'] == 1
            assert summary.json()['automation']['jobs_24h'] == {}
            accounts = client.get('/api/v1/accounts').json()
            assert [a['id'] for a in accounts] == [account['id']]
            assert client.get('/api/v1/reports').json()['total'] == 0
            assert client.get('/api/v1/jobs').json()['total'] == 0
            assert client.get(f'/api/v1/reports/{report.id}/download').status_code == 404
            with session_scope() as db:
                from app.services.seed import seed_reference_data
                seed_reference_data(db)  # Startup remains idempotent with hidden demo providers.
                assert db.scalar(select(func.count(BankProvider.id)).where(BankProvider.is_demo.is_(True))) == 0
                core = BankAccount.__table__
                assert db.scalar(select(func.count()).select_from(core).where(core.c.is_demo.is_(True))) == 10
                assert db.scalar(select(Organization.demo_mode)) is True  # Records retained, never presented as real.
        finally:
            env.undo()
            get_settings.cache_clear()
