"""Synthetic-only reversible list deletion; no bank data or immutable audit records lost."""
import uuid
from datetime import datetime,UTC
from decimal import Decimal
from types import SimpleNamespace
from sqlalchemy import select,func
from app.database.session import session_scope
from app.models.banking import BankAccount
from app.models.transactions import Transaction
from app.models.system import AuditLog
from app.models.statements import Statement
from app.automation.queue import enqueue
from app.balances.service import record_snapshot
from tests.test_workspace_exports import data


def apply(client,resource,ids,action='archive'):
    body={'ids':ids,'action':action}
    preview=client.post(f'/api/v1/records/{resource}/archive-preview',json=body)
    assert preview.status_code==200,preview.text
    result=client.post(f'/api/v1/records/{resource}/archive',json={**body,'ids':preview.json()['ids']})
    assert result.status_code==200,result.text
    return result.json()


def test_transaction_preview_archive_and_restore_preserve_original_values(client,owner):
    account,ids=data(client)
    preview=client.post('/api/v1/records/transactions/archive-preview',json={'ids':[ids[0]]})
    assert preview.status_code==200
    assert client.get('/api/v1/transactions').json()['total']==3
    assert apply(client,'transactions',[ids[0]])['count']==1
    assert client.get('/api/v1/transactions').json()['total']==2
    assert client.get('/api/v1/transactions',params={'archived':'true'}).json()['total']==1
    with session_scope() as db:
        row=db.get(Transaction,uuid.UUID(ids[0]))
        assert row.amount==Decimal('-20') and row.description=='First fee'
        assert db.scalar(select(func.count()).select_from(Transaction))==3
    assert client.post('/api/v1/exports/transactions',json={'ids':[ids[0]]}).status_code==404
    assert client.post('/api/v1/exports/transactions',json={'ids':[ids[0]],'filters':{'archived':True}}).status_code==200
    apply(client,'transactions',[ids[0]],'restore')
    assert client.get('/api/v1/transactions').json()['total']==3


def test_running_jobs_blocked_and_queued_jobs_cancelled_before_archive(client,owner):
    account,_=data(client)
    with session_scope() as db:
        bank=db.get(BankAccount,uuid.UUID(account['id']))
        ids={}
        for status in ('queued','failed','running'):
            job,_=enqueue(db,tenant_id=bank.tenant_id,account_id=bank.id,job_type='balance_email',payload={})
            job.status=status
            ids[status]=str(job.id)
    preview=client.post('/api/v1/records/jobs/archive-preview',json={'filters':{'account_id':account['id']}}).json()
    assert preview['count']==2 and preview['blocked']==1
    assert client.post('/api/v1/records/jobs/archive',json={'ids':[ids['running']]}).status_code==409
    result=client.post('/api/v1/records/jobs/archive',json={'ids':preview['ids']})
    assert result.status_code==200 and result.json()['cancelled_jobs']==1
    assert client.get('/api/v1/jobs').json()['total']==1
    assert client.get('/api/v1/jobs',params={'archived':'true'}).json()['total']==2
    apply(client,'jobs',[ids['queued']],'restore')
    restored=client.get('/api/v1/jobs/'+ids['queued']).json()
    assert restored['status']=='cancelled'


def test_statement_native_archive_can_be_restored_without_deleting_its_file(client,owner):
    account,_=data(client)
    response=client.post('/api/v1/statements/upload',data={'account_id':account['id']},files={
        'file':('synthetic.csv',b'Date,Description,Debit,Credit,Balance\n2026-01-02,Fee,20.00,,80.00\n','text/csv')})
    assert response.status_code==201
    sid=response.json()['statement']['id']
    apply(client,'statements',[sid])
    assert client.get('/api/v1/statements').json()['total']==0
    assert client.get('/api/v1/statements',params={'archived':'true'}).json()['total']==1
    with session_scope() as db:
        statement=db.get(Statement,uuid.UUID(sid))
        assert statement.deleted_at is not None and statement.file is not None
    apply(client,'statements',[sid],'restore')
    assert client.get('/api/v1/statements/'+sid).status_code==200


def test_audit_list_archive_does_not_modify_or_delete_immutable_audit_event(client,owner):
    data(client)
    entry=client.get('/api/v1/audit-logs').json()['items'][0]
    apply(client,'audit',[entry['id']])
    with session_scope() as db:
        original=db.get(AuditLog,uuid.UUID(entry['id']))
        assert original.action==entry['action']
    archived=client.get('/api/v1/audit-logs',params={'archived':'true'}).json()
    assert entry['id'] in [r['id'] for r in archived['items']]
    active=client.get('/api/v1/audit-logs').json()
    assert entry['id'] not in [r['id'] for r in active['items']]
    apply(client,'audit',[entry['id']],'restore')
    assert entry['id'] in [r['id'] for r in client.get('/api/v1/audit-logs').json()['items']]


def test_balances_hide_account_row_without_deleting_account_or_snapshots(client,owner):
    account,_=data(client)
    with session_scope() as db:
        bank=db.get(BankAccount,uuid.UUID(account['id']))
        record_snapshot(db,account=bank,balance_type='available',amount=Decimal('80'),currency='INR',as_of=datetime.now(UTC),source='provider')
    apply(client,'balances',[account['id']])
    assert client.get('/api/v1/balances').json()==[]
    assert len(client.get('/api/v1/balances',params={'archived':'true'}).json())==1
    assert client.get('/api/v1/accounts/'+account['id']).status_code==200
    apply(client,'balances',[account['id']],'restore')
    assert len(client.get('/api/v1/balances').json())==1


def test_bulk_delete_requires_permission_and_explicit_confirmed_ids(client,owner):
    account,ids=data(client)
    assert client.post('/api/v1/records/transactions/archive',json={}).status_code==422
    assert client.post('/api/v1/records/transactions/archive',json={'ids':[str(uuid.uuid4())]}).status_code==404
    from app.api.deps import get_principal
    client.app.dependency_overrides[get_principal]=lambda:SimpleNamespace(has=lambda code:False)
    try:
        assert client.post('/api/v1/records/transactions/archive-preview',json={'ids':ids}).status_code==403
    finally:
        client.app.dependency_overrides.pop(get_principal,None)
