"""Synthetic browser lifecycle and genuine completion-state checks
no live bank or SMTP."""
import uuid
from datetime import datetime,UTC
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import Mock,MagicMock
import fitz
import pytest
from sqlalchemy import select
from app.database.session import session_scope
from app.models.banking import BankAccount
from app.models.automation import AutomationJob,AutomationSettings
from app.models.system import SystemSetting
from app.automation.queue import enqueue
from app.automation.browser_completion import wait_for_completion
from app.balances.service import record_snapshot,check_low_balance
from app.services.monitoring import save_settings,MonitoringSettings
from app.services.account_mail import save_mail,MailUpdate
from app.statements.storage import save_generated,sha256_bytes
from app.integrations.base.adapter import UserActionRequired
from tests.test_automation_first import _hdfc_manual_account
from app.workers.worker import run_pending_once


def prepare(db,account):
    bank=db.get(BankAccount,uuid.UUID(account['id']))
    bank.low_balance_threshold=Decimal('100')
    save_settings(db,bank,MonitoringSettings(email_enabled=True,recipients=['recipient@example.com']),None)
    save_mail(db,bank,MailUpdate(host='smtp.example.com',sender='sender@example.com'),None)
    job,_=enqueue(db,tenant_id=bank.tenant_id,account_id=bank.id,job_type='open_bank_login',payload={})
    job.result={'observation_captured':True,'screenshot_available':True}
    with fitz.open() as pdf:
        png=pdf.new_page(width=20,height=20).get_pixmap().tobytes('png')
    path=save_generated('bank_evidence',bank.tenant_id,f'observations/{job.id}.png',png)
    image=SystemSetting(tenant_id=bank.tenant_id,key=f'bank_observation:{bank.id}',value={
        'job_id':str(job.id),'image_path':path,'image_sha256':sha256_bytes(png)})
    db.add(image)
    record_snapshot(db,account=bank,balance_type='available',amount=Decimal('80'),currency='INR',
        as_of=datetime.now(UTC),source='browser',verification_status='bank_page_observed',job_id=job.id)
    check_low_balance(db,bank,run_job_id=job.id)
    db.flush()
    return bank,job,image


def test_completion_waits_for_smtp_acceptance_and_verifies_actual_image(client,owner,monkeypatch):
    account=_hdfc_manual_account(client)
    with session_scope() as db:
        bank,job,_=prepare(db,account)
        progress=Mock()
        def deliver(_):
            email=db.scalar(select(AutomationJob).where(AutomationJob.job_type=='balance_email'))
            email.status='succeeded'
            email.result={'email_sent':True}
            db.commit()
        monkeypatch.setattr('app.automation.browser_completion.time.sleep',deliver)
        result=wait_for_completion(SimpleNamespace(db=db,job=job,progress=progress),bank,5)
        assert result['processing_complete'] and result['screenshot_verified'] and result['email_status']=='accepted'
        assert progress.call_args_list[0].args[0]==85
        assert progress.call_args_list[-1].args[0]==97


def test_missing_image_never_counts_as_a_completed_bank_run(client,owner):
    account=_hdfc_manual_account(client)
    with session_scope() as db:
        bank,job,image=prepare(db,account)
        image.value={**image.value,'image_path':'missing.png'}
        db.commit()
        with pytest.raises(UserActionRequired) as failure:
            wait_for_completion(SimpleNamespace(db=db,job=job,progress=Mock()),bank,0)
        assert failure.value.action=='processing_pending'


def test_manual_real_balance_report_is_deduplicated_and_can_run_while_schedule_is_paused(client,owner,monkeypatch):
    account=_hdfc_manual_account(client)
    with session_scope() as db:
        bank=db.get(BankAccount,uuid.UUID(account['id']))
        bank.low_balance_threshold=Decimal('100')
        save_settings(db,bank,MonitoringSettings(email_enabled=True,recipients=['recipient@example.com']),None)
        save_mail(db,bank,MailUpdate(host='smtp.example.com',sender='sender@example.com'),None)
        settings=db.scalar(select(AutomationSettings))
        if settings:
            settings.paused=True
        else:
            db.add(AutomationSettings(tenant_id=bank.tenant_id,paused=True))
        record_snapshot(db,account=bank,balance_type='available',amount=Decimal('80'),currency='INR',as_of=datetime.now(UTC),source='provider')
        check_low_balance(db,bank)
    first=client.post(f"/api/v1/accounts/{account['id']}/send-balance-report")
    assert first.status_code==202,first.text
    second=client.post(f"/api/v1/accounts/{account['id']}/send-balance-report")
    assert first.json()['created'] is False and second.json()['created'] is False
    assert first.json()['job_id']==second.json()['job_id']
    smtp=MagicMock()
    smtp.__enter__.return_value=smtp
    smtp.send_message.return_value={}
    monkeypatch.setattr('app.notifications.email.smtplib.SMTP',lambda *a,**kw:smtp)
    assert run_pending_once()==1
    with session_scope() as db:
        email=db.get(AutomationJob,uuid.UUID(first.json()['job_id']))
        assert email.status=='succeeded' and email.result['email_sent'] is True
    assert '80.00' in smtp.send_message.call_args.args[0].get_body(preferencelist=('plain',)).get_content()


def test_browser_calls_completion_before_disposing_approved_window(monkeypatch):
    from datetime import date
    from app.integrations.banks import browser_engine
    from app.integrations.banks.profiles import HDFC
    page=Mock(url='https://now.hdfc.bank.in/retail-app/my-accounts/download-statements')
    page.is_closed.return_value=False
    logout=Mock()
    logout.count.return_value=1
    page.get_by_role.return_value=logout
    pw=MagicMock()
    browser=pw.__enter__.return_value.chromium.launch.return_value
    context=browser.new_context.return_value
    context.new_page.return_value=page
    monkeypatch.setattr('playwright.sync_api.sync_playwright',lambda:pw)
    monkeypatch.setattr(browser_engine,'validate_url',lambda *a,**kw:None)
    monkeypatch.setattr(browser_engine,'install_native_domain_guard',lambda *a,**kw:None)
    monkeypatch.setattr(browser_engine,'open_bank_qr_login',lambda *a:True)
    monkeypatch.setattr(browser_engine,'get_settings',lambda:SimpleNamespace(browser_automation_enabled=True,browser_channel='msedge',browser_login_timeout_seconds=600))
    finished=[]
    def complete(files,page):
        browser.close.assert_not_called()
        context.close.assert_not_called()
        finished.append(True)
    browser_engine.retrieve(HDFC,customer_id='',masked_number='XXXX0127',password='',qr_login=True,
        login_only=True,date_from=date(2026,1,1),date_to=date(2026,1,31),progress=Mock(),
        session_control=Mock(side_effect=browser_engine.BankObservationCaptured()),on_collected=complete)
    assert finished==[True]
    browser.close.assert_called_once()


def test_bank_files_are_persisted_and_account_lock_released_before_browser_completion(client,owner,monkeypatch):
    import zlib
    from sqlalchemy import text
    from app.database.session import get_engine
    from app.automation import browser_jobs
    from app.core.config import get_settings
    from app.automation.browser_completion import screenshot_verified
    from tests.test_browser_banking import configure_account
    from tests.test_monitoring import CSV
    monkeypatch.setenv('BROWSER_AUTOMATION_ENABLED','true')
    get_settings.cache_clear()
    with fitz.open() as pdf:
        png=pdf.new_page(width=20,height=20).get_pixmap().tobytes('png')
    calls=[]
    def complete(ctx,account,timeout,wait=None):
        assert screenshot_verified(ctx.db,ctx.job)
        assert (ctx.job.result or {}).get('statement_ids')
        lock_key=zlib.crc32(account.id.bytes)&0x7FFFFFFF
        with get_engine().connect() as connection:
            assert connection.execute(text('SELECT pg_try_advisory_lock(:k)'),{'k':lock_key}).scalar() is True
            connection.execute(text('SELECT pg_advisory_unlock(:k)'),{'k':lock_key})
            connection.commit()
        calls.append('verified_inside_browser')
        return {'processing_complete':True,'screenshot_verified':True,'email_status':'disabled'}
    def retrieve(profile,**kwargs):
        kwargs['on_statement_screenshot'](png)
        kwargs['on_collected']([('synthetic.csv',CSV)])
        assert calls==['verified_inside_browser']
        return [('synthetic.csv',CSV)]
    monkeypatch.setattr(browser_jobs,'retrieve',retrieve)
    monkeypatch.setattr('app.automation.browser_completion.wait_for_completion',complete)
    try:
        account,job_id=configure_account(client)
        run_pending_once(limit=1)
        with session_scope() as db:
            job=db.get(AutomationJob,uuid.UUID(str(job_id)))
            assert job.status=='succeeded',job.error_message
            assert job.result['processing_complete'] is True
    finally:
        get_settings.cache_clear()
