"""Real workflow invariants using synthetic records in the isolated test database."""
import uuid
from datetime import date
from decimal import Decimal
from sqlalchemy import select
from app.database.session import session_scope
from app.models.banking import BankAccount
from app.models.reconciliation import ReconciliationSession
from app.models.transactions import BookEntry, Transaction
from app.transactions.ingest import ingest, IncomingTransaction
from tests.test_automation_first import _hdfc_manual_account


def setup_run(client, with_book=True):
    account = _hdfc_manual_account(client)
    with session_scope() as db:
        bank = db.get(BankAccount, uuid.UUID(account['id']))
        ingest(db, bank, [IncomingTransaction(booking_date=date(2026,1,2), description='Receipt',
            reference='REF1', debit=Decimal(0), credit=Decimal(100), currency='INR')], source='provider')
        tx = db.scalar(select(Transaction).where(Transaction.account_id == bank.id))
        txid = str(tx.id)
        bookid = None
        if with_book:
            book = BookEntry(tenant_id=bank.tenant_id,account_id=bank.id,entry_date=date(2026,1,2),
                description='Receipt',reference='REF1',amount=Decimal(90),currency='INR',source='manual',is_demo=False)
            db.add(book)
            db.flush()
            bookid = str(book.id)
    response = client.post('/api/v1/reconciliation/run',json={'account_id':account['id'],
        'period_start':'2026-01-01','period_end':'2026-01-31'})
    assert response.status_code == 201, response.text
    return response.json(), txid, bookid


def test_no_evidence_is_never_balanced(client, owner):
    run, _, _ = setup_run(client, with_book=False)
    assert run['status']=='completed_with_exceptions'
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    assert any(e['exception_type']=='verification_missing' for e in detail['exceptions'])
    # Old runs with the previous misleading status also get a truthful presentation.
    with session_scope() as db:
        db.get(ReconciliationSession,uuid.UUID(run['id'])).status='balanced'
    assert client.get('/api/v1/reconciliation/sessions/'+run['id']).json()['status']!='balanced'


def test_reject_then_manual_updates_counts_and_blocks_double_matching(client, owner):
    run, txid, bookid=setup_run(client)
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    suggestion=next(m for m in detail['matches'] if m['status']=='suggested')
    path='/api/v1/reconciliation/matches/'+suggestion['id']+'/decision'
    assert client.post(path,json={'decision':'reject'}).status_code==200
    assert client.post(path,json={'decision':'confirm'}).status_code==409
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    assert detail['suggested_count']==0
    assert {e['exception_type'] for e in detail['exceptions']} >= {'unmatched_bank','unmatched_book'}
    path='/api/v1/reconciliation/sessions/'+run['id']+'/manual-match'
    body={'transaction_id':txid,'book_entry_id':bookid}
    assert client.post(path,json=body).status_code==422
    body['note']='Documented difference under investigation'
    assert client.post(path,json=body).status_code==201
    assert client.post(path,json=body).status_code==409
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    assert detail['matched_count']==1 and detail['suggested_count']==0
    assert all(e['status']=='resolved' for e in detail['exceptions'] if e['exception_type'].startswith('unmatched_'))
    assert any(e['status']=='open' for e in detail['exceptions'] if e['exception_type']=='amount_mismatch')


def test_manual_match_checks_period_and_currency(client, owner):
    run, txid, bookid=setup_run(client)
    # Reject suggestion first, then verify source invariants cannot be bypassed.
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    m=next(m for m in detail['matches'] if m['status']=='suggested')
    client.post('/api/v1/reconciliation/matches/'+m['id']+'/decision',json={'decision':'reject'})
    path='/api/v1/reconciliation/sessions/'+run['id']+'/manual-match'
    body={'transaction_id':txid,'book_entry_id':bookid,'note':'Reviewed difference'}
    with session_scope() as db:
        db.get(BookEntry,uuid.UUID(bookid)).currency='USD'
    assert client.post(path,json=body).status_code==422
    with session_scope() as db:
        db.get(BookEntry,uuid.UUID(bookid)).currency='INR'
        bank = db.get(BankAccount,db.get(Transaction,uuid.UUID(txid)).account_id)
        result = ingest(db,bank,[IncomingTransaction(booking_date=date(2026,2,2),description='Other receipt',
            reference='OTHER',debit=Decimal(0),credit=Decimal(100),currency='INR')],source='provider')
        body['transaction_id']=str(result.inserted_ids[0])
    assert client.post(path,json=body).status_code==422


def test_manual_amount_difference_remains_open_without_a_previous_suggestion(client, owner):
    run,txid,bookid=setup_run(client)
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    suggestion=next(m for m in detail['matches'] if m['status']=='suggested')
    client.post('/api/v1/reconciliation/matches/'+suggestion['id']+'/decision',json={'decision':'reject'})
    # A reviewed old exception must not hide a new manually paired amount difference.
    for exc in detail['exceptions']:
        if exc['exception_type']=='amount_mismatch':
            client.patch('/api/v1/reconciliation/exceptions/'+exc['id'],json={'status':'resolved','note':'Old suggestion rejected'})
    response=client.post('/api/v1/reconciliation/sessions/'+run['id']+'/manual-match',
        json={'transaction_id':txid,'book_entry_id':bookid,'note':'Different amount documented'})
    assert response.status_code==201, response.text
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    assert detail['status']=='completed_with_exceptions'
    assert any(e['exception_type']=='amount_mismatch' and e['status']=='open' for e in detail['exceptions'])


def test_detail_offers_an_overlapping_valid_statement_without_changing_old_run(client, owner):
    run,_,_=setup_run(client,with_book=False)
    csv=b'Date,Description,Debit,Credit,Balance\n2026-01-02,Receipt,,100.00,100.00\n2026-01-03,Fee,20.00,,80.00\n'
    response=client.post('/api/v1/statements/upload',data={'account_id':run['account_id']},
        files={'file':('partial-period.csv',csv,'text/csv')})
    assert response.status_code==201, response.text
    statement=response.json()['statement']
    detail=client.get('/api/v1/reconciliation/sessions/'+run['id']).json()
    assert detail['available_statement_id']==statement['id']
    assert detail['statement_id'] is None
    assert detail['period_start']=='2026-01-01'
