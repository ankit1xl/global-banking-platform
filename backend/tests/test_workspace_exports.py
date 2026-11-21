"""Synthetic records only: exports, SMTP history, and missing-rate analytics."""
import uuid
from datetime import datetime,UTC
from decimal import Decimal
from app.database.session import session_scope
from app.models.banking import BankAccount
from app.automation.queue import enqueue
from app.transactions.ingest import ingest,IncomingTransaction
from app.balances.service import record_snapshot
from tests.test_automation_first import _hdfc_manual_account


def data(client):
    a=_hdfc_manual_account(client)
    with session_scope() as db:
        bank=db.get(BankAccount,uuid.UUID(a['id']))
        result=ingest(db,bank,[IncomingTransaction(booking_date=datetime.now(UTC).date(),description=d,
            debit=Decimal('20'),credit=Decimal(0),currency='INR',running_balance=Decimal('80'))
            for d in ['First fee','=SUM(1,2)','Third fee']],source='provider')
    return a,[str(x) for x in result.inserted_ids]


def test_export_selected_and_all_filtered_without_pagination_or_payloads(client,owner):
    a,ids=data(client)
    first=client.get('/api/v1/transactions',params={'account_id':a['id'],'page_size':1}).json()
    assert len(first['items'])==1
    response=client.post('/api/v1/exports/transactions',json={'format':'csv','filters':{'account_id':a['id']}})
    assert response.status_code==200,response.text
    assert response.headers['x-export-rows']=='3'
    assert "'=SUM(1,2)" in response.text
    selected=client.post('/api/v1/exports/transactions',json={'format':'xlsx','ids':[ids[0]],'filters':{}})
    assert selected.status_code==200 and selected.content[:2]==b'PK'
    assert selected.headers['x-export-rows']=='1'
    missing=client.post('/api/v1/exports/transactions',json={'ids':[str(uuid.uuid4())]})
    assert missing.status_code==404
    assert client.post('/api/v1/exports/transactions',json={'ids':[]}).status_code==422


def test_job_and_statement_export_filter_and_secrets_are_excluded(client,owner):
    a,_=data(client)
    with session_scope() as db:
        bank=db.get(BankAccount,uuid.UUID(a['id']))
        for status in ('failed','succeeded'):
            job,_=enqueue(db,tenant_id=bank.tenant_id,account_id=bank.id,job_type='balance_email',payload={'secret':'NEVER_EXPORT_SECRET'})
            job.status=status
    r=client.post('/api/v1/exports/jobs',json={'filters':{'status':'failed','account_id':a['id']}})
    assert r.status_code==200 and r.headers['x-export-rows']=='1'
    assert 'NEVER_EXPORT_SECRET' not in r.text
    upload=client.post('/api/v1/statements/upload',data={'account_id':a['id']},
        files={'file':('synthetic.csv',b'Date,Description,Debit,Credit,Balance\n2026-01-02,Fee,20.00,,80.00\n','text/csv')})
    assert upload.status_code==201
    r=client.post('/api/v1/exports/statements',json={'ids':[upload.json()['statement']['id']]})
    assert r.status_code==200 and 'synthetic.csv' in r.text
    assert client.post('/api/v1/exports/audit',json={}).status_code==200
    import io
    import zipfile
    files=client.post('/api/v1/exports/statements',json={'format':'zip','ids':[upload.json()['statement']['id']]})
    assert files.status_code==200,files.text
    with zipfile.ZipFile(io.BytesIO(files.content)) as archive:
        assert 'manifest.csv' in archive.namelist()
        assert len(archive.namelist())==2


def test_mail_counts_distinguish_configured_from_delivered_and_skipped(client,owner):
    a,_=data(client)
    with session_scope() as db:
        bank=db.get(BankAccount,uuid.UUID(a['id']))
        for status,result in [('succeeded',{'email_sent':True,'recipient_count':1}),('succeeded',{'skipped':'Newer balance exists'}),('failed',{}),('queued',{})]:
            job,_=enqueue(db,tenant_id=bank.tenant_id,account_id=bank.id,job_type='balance_email',payload={})
            job.status,job.result=status,result
    response=client.get('/api/v1/mail-activity')
    assert response.status_code==200,response.text
    body=response.json()
    assert body['counts']=={'accepted':1,'skipped':1,'failed':1,'pending':1,'cancelled':0}
    assert 'password' not in response.text.lower()
    assert 'encrypted' not in response.text.lower()
    filtered=client.get('/api/v1/mail-activity',params={'status':'accepted'}).json()
    assert filtered['total']==1 and filtered['items'][0]['status']=='accepted'


def test_missing_rates_are_not_zero_balances_and_native_view_does_not_change_settings(client,owner):
    a,_=data(client)
    with session_scope() as db:
        bank=db.get(BankAccount,uuid.UUID(a['id']))
        record_snapshot(db,account=bank,balance_type='available',amount=Decimal('80'),currency='INR',as_of=datetime.now(UTC),source='provider')
    summary=client.get('/api/v1/analytics/summary').json()
    assert summary['reporting_currency']=='GBP'
    assert summary['reported_balance']['total_reporting'] is None
    history=client.get('/api/v1/analytics/balance-history').json()
    assert all(r['balance'] is None for r in history['series'])
    native=client.get('/api/v1/analytics/summary',params={'currency':'INR'}).json()
    assert native['reported_balance']['total_reporting']==80
    assert client.get('/api/v1/analytics/summary').json()['reporting_currency']=='GBP'
    export=client.post('/api/v1/exports/balances',json={'ids':[a['id']]})
    assert export.status_code==200,export.text
    assert 'available' in export.text and '80' in export.text


def test_real_analytics_and_balance_view_exclude_saved_demo_accounts(client,owner):
    a,_=data(client)
    seeded=client.post('/api/v1/settings/demo/seed')
    assert seeded.status_code==200
    all_balances=client.get('/api/v1/balances').json()
    real_balances=client.get('/api/v1/balances',params={'include_demo':'false'}).json()
    assert len(all_balances)>len(real_balances)==1
    real=client.get('/api/v1/analytics/summary',params={'include_demo':'false','currency':'INR'}).json()
    assert real['total_accounts']==1 and real['demo_accounts']==0
    assert client.get('/api/v1/analytics/distributions',params={'include_demo':'false','currency':'INR'}).status_code==200
    assert client.get('/api/v1/analytics/reconciliation-performance',params={'include_demo':'false'}).status_code==200
