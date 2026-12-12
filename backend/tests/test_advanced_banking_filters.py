import uuid
from datetime import date
from app.database.session import session_scope
from app.models import BankAccount
from app.statements.pipeline import register_statement
from tests.test_automation_first import _hdfc_manual_account
from tests.test_browser_banking import CSV


def test_statement_bank_country_currency_format_and_filename_filters_match_exports(client, owner):
    account = _hdfc_manual_account(client)
    with session_scope() as db:
        a = db.get(BankAccount, uuid.UUID(account['id']))
        st, _ = register_statement(db, account=a, content=CSV, filename='original-november.csv',
            source='browser_download', period_start=date(2026,11,1), period_end=date(2026,11,30))
        statement_id=str(st.id)
    filters={'bank_id':account['institution']['id'],'country':'IN','currency':'INR','file_format':'csv',
        'q':'november','date_from':'2026-11-15','date_to':'2026-11-25','source':'browser_download'}
    response=client.get('/api/v1/statements',params=filters)
    assert response.status_code==200, response.text
    assert [s['id'] for s in response.json()['items']]==[statement_id]
    exported=client.post('/api/v1/exports/statements',json={'format':'csv','filters':filters})
    assert exported.status_code==200, exported.text
    assert 'original-november.csv' in exported.text
    for key,value in [('bank_id',str(uuid.uuid4())),('country','AE'),('currency','USD'),('file_format','pdf'),('q','missing-file')]:
        response=client.get('/api/v1/statements',params={**filters,key:value})
        assert response.status_code==200 and response.json()['total']==0
    assert client.get('/api/v1/statements',params={'date_from':'2026-12-01','date_to':'2026-11-01'}).status_code==422


def test_bank_directory_filters_use_current_tenant_account_counts(client, owner):
    account=_hdfc_manual_account(client)
    bank_id=account['institution']['id']
    response=client.get('/api/v1/institutions',params={'country':'IN','has_accounts':True})
    assert response.status_code==200
    assert bank_id in [r['id'] for r in response.json()['items']]
    response=client.get('/api/v1/institutions',params={'country':'IN','has_accounts':False})
    assert bank_id not in [r['id'] for r in response.json()['items']]


def test_transaction_country_filter_matches_table_export(client, owner):
    from decimal import Decimal
    from app.transactions.ingest import IncomingTransaction, ingest
    account=_hdfc_manual_account(client)
    with session_scope() as db:
        a=db.get(BankAccount,uuid.UUID(account['id']))
        ingest(db,account=a,items=[IncomingTransaction(booking_date=date(2026,11,2),description='SYNTHETIC-COUNTRY-FILTER',
            debit=Decimal('0'),credit=Decimal('25'),currency='INR')],source='provider')
    assert client.get('/api/v1/transactions',params={'country':'IN','account_id':account['id']}).json()['total']==1
    assert client.get('/api/v1/transactions',params={'country':'AE','account_id':account['id']}).json()['total']==0
    response=client.post('/api/v1/exports/transactions',json={'format':'csv','filters':{'country':'AE','account_id':account['id']}})
    assert response.status_code==200 and 'SYNTHETIC-COUNTRY-FILTER' not in response.text
    legacy=client.get('/api/v1/transactions/export',params={'country':'AE','account_id':account['id']})
    assert legacy.status_code==200 and 'SYNTHETIC-COUNTRY-FILTER' not in legacy.text
