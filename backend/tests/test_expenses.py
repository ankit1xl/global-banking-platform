import io
import uuid
from datetime import UTC,date,datetime,timedelta
from decimal import Decimal
from types import SimpleNamespace
import fitz
import pytest
from openpyxl import load_workbook
from sqlalchemy import select
from app.database.session import session_scope
from app.models import BankAccount,Transaction,Statement,ExpenseAssignment,ExpenseBudgetAlert,ExpenseReportShare,ExpenseShareAccess,User,Role,AutomationJob
from app.transactions.ingest import IncomingTransaction,ingest
from app.statements.pipeline import register_statement


def add_account(client,name,currency='GBP',country='GB'):
    bank=client.post('/api/v1/institutions',json={'name':name,'country_code':country})
    assert bank.status_code==201,bank.text
    result=client.post('/api/v1/accounts',json={'institution_id':bank.json()['id'],'nickname':name+' account','currency':currency,'country_code':country,'account_type':'current','account_number':str(uuid.uuid4().int)[:16]})
    assert result.status_code==201,result.text
    return result.json()


def add_tx(db,a,description,amount,when=date(2026,12,2),reference=None,source='provider',statement_id=None):
    key=str(uuid.uuid4())
    result=ingest(db,account=a,items=[IncomingTransaction(booking_date=when,description=description,debit=max(-Decimal(str(amount)),Decimal(0)),credit=max(Decimal(str(amount)),Decimal(0)),currency=a.currency,reference=reference,provider_transaction_id=key)],source=source,statement_id=statement_id)
    db.flush()
    return str(db.scalar(select(Transaction.id).where(Transaction.account_id==a.id,Transaction.provider_transaction_id==key)))

@pytest.fixture
def expenses(client,owner,monkeypatch):
    import app.services.expenses as service
    import app.services.expense_budgets as budgets
    monkeypatch.setattr(service,'today_for',lambda *_:date(2026,12,12));monkeypatch.setattr(budgets,'today_for',lambda *_:date(2026,12,12))
    a=add_account(client,'Alpha Bank');b=add_account(client,'Beta Bank');c=add_account(client,'US Bank','USD','US')
    with session_scope() as db:
        aa=db.get(BankAccount,uuid.UUID(a['id']));bb=db.get(BankAccount,uuid.UUID(b['id']));cc=db.get(BankAccount,uuid.UUID(c['id']))
        ids={'rent':add_tx(db,aa,'Rent payment',-100),'groceries':add_tx(db,bb,'Groceries market',-200,date(2026,12,4)),
             'transfer':add_tx(db,aa,'Own account transfer',-50,date(2026,12,3),'OWNREF12345'),
             'credit':add_tx(db,bb,'Own transfer received',50,date(2026,12,3),'OWNREF12345'),
             'salary':add_tx(db,aa,'Salary credit',1000,date(2026,12,4)),
             'refund':add_tx(db,aa,'Rent refund',20,date(2026,12,5)),
             'usd':add_tx(db,cc,'Travel hotel',-30,date(2026,12,6)),
             'previous':add_tx(db,aa,'Previous month rent',-80,date(2026,11,2)),
             'last_year':add_tx(db,aa,'Last year rent',-60,date(2025,12,2))}
        st,_=register_statement(db,account=aa,content=b'Date,Description,Debit,Credit,Balance\n2026-12-01,Opening,0,0,100\n',filename='pending.csv',source='upload',period_start=date(2026,12,1),period_end=date(2026,12,31))
        ids['pending']=add_tx(db,aa,'Pending debit',-40,source='statement',statement_id=st.id)
    with session_scope() as db:original_category=str(db.get(Transaction,uuid.UUID(ids['rent'])).category_id)
    return {'original_category':original_category,'a':a,'b':b,'c':c,'ids':ids,'filters':{'month':12,'year':2026}}


def facts(client,e,**extra):
    response=client.get('/api/v1/expenses/facts',params={**e['filters'],**extra})
    assert response.status_code==200,response.text
    return response.json()


def test_verified_multi_bank_currency_credit_and_transfer_rules(client,expenses):
    value=facts(client,expenses)
    totals={m['currency']:m for m in value['metrics']}
    assert Decimal(totals['GBP']['expenditure'])==300
    assert Decimal(totals['USD']['expenditure'])==30
    assert Decimal(totals['GBP']['pending_amount'])==40
    assert Decimal(totals['GBP']['internal_excluded'])==50
    assert value['linked_accounts']==3 and any(not c['complete_statement_coverage'] for c in value['coverage'])
    assert Decimal(next(m for m in facts(client,expenses,include_internal=True)['metrics'] if m['currency']=='GBP')['expenditure'])==350
    only=facts(client,expenses,bank_id=expenses['b']['institution']['id'])
    assert Decimal(only['metrics'][0]['expenditure'])==200
    assert len(only['coverage'])==1


def test_monthly_comparisons_ytd_and_incomplete_periods(client,expenses):
    result=facts(client,expenses,currency='GBP')
    m=result['metrics'][0]
    assert Decimal(m['current_month'])==300 and Decimal(m['previous_month'])==80
    assert Decimal(m['year_to_date'])==380
    compare=result['comparison']
    assert compare['incomplete_current_month'] is True
    assert compare['current_to']=='2026-12-12' and compare['previous_to']=='2026-11-12'
    assert Decimal(compare['metrics'][0]['difference'])==220
    assert Decimal(compare['metrics'][0]['last_year'])==60


def test_category_overlay_refunds_and_source_immutability(client,expenses):
    category=next(c for c in client.get('/api/v1/expenses/categories').json() if c['name']=='Rent')
    url='/api/v1/expenses/transactions/'
    assert client.put(url+expenses['ids']['rent']+'/review',json={'category_id':category['id'],'note':'Reviewed source rent'}).status_code==200
    assert client.put(url+expenses['ids']['refund']+'/review',json={'refund_of_id':expenses['ids']['rent'],'note':'Confirmed linked refund'}).status_code==200
    result=facts(client,expenses,currency='GBP',category_id=category['id'],net_refunds=True)
    assert Decimal(result['metrics'][0]['expenditure'])==80
    assert Decimal(result['metrics'][0]['refunds'])==20
    with session_scope() as db:
        rent=db.get(Transaction,uuid.UUID(expenses['ids']['rent']))
        assert str(rent.category_id)==expenses['original_category'] and rent.debit==100 and rent.description=='Rent payment'
    custom=client.post('/api/v1/expenses/categories',json={'name':'Office supplies custom','keywords':['stationery']})
    assert custom.status_code==201
    assert client.put('/api/v1/expenses/categories/'+custom.json()['id'],json={'name':'Office stationery','keywords':['stationery'],'colour':'#112233'}).status_code==200


def test_duplicate_review_removes_only_confirmed_duplicate(client,expenses):
    with session_scope() as db:
        a=db.get(BankAccount,uuid.UUID(expenses['a']['id']))
        duplicate=add_tx(db,a,'Rent payment duplicate copy',-100)
    assert Decimal(next(m for m in facts(client,expenses)['metrics'] if m['currency']=='GBP')['expenditure'])==400
    response=client.put(f'/api/v1/expenses/transactions/{duplicate}/review',json={'duplicate_of_id':expenses['ids']['rent'],'note':'Confirmed duplicate source'})
    assert response.status_code==200,response.text
    assert Decimal(next(m for m in facts(client,expenses)['metrics'] if m['currency']=='GBP')['expenditure'])==300
    with session_scope() as db:assert db.get(Transaction,uuid.UUID(duplicate)).debit==100


def test_local_suggestions_need_approval_and_ai_unavailable_is_explicit(client,expenses):
    response=client.post('/api/v1/expenses/suggestions',json={'transaction_ids':[expenses['ids']['rent']],'method':'local'})
    assert response.status_code==200 and response.json()['suggestions']==1
    with session_scope() as db:
        row=db.scalar(select(ExpenseAssignment).where(ExpenseAssignment.transaction_id==uuid.UUID(expenses['ids']['rent'])))
        assert row.category_id is None and row.suggestion['status']=='pending_review'
    response=client.post('/api/v1/expenses/suggestions',json={'transaction_ids':[expenses['ids']['rent']],'method':'ai','consent':True,'provider':'openai','model':'test'})
    assert response.status_code==422


def test_ai_accepts_only_real_transaction_category_and_quote(client,expenses,monkeypatch):
    from app.services import intelligence
    category=next(c for c in client.get('/api/v1/expenses/categories').json() if c['name']=='Rent')
    monkeypatch.setattr(intelligence,'config',lambda *_:{'provider':'openai','model':'synthetic-test','api_key':'not-real','external_processing_enabled':True})
    monkeypatch.setattr(intelligence,'external_analysis',lambda *a,**k:{'suggestions':[{'transaction_id':expenses['ids']['rent'],'category_id':category['id'],'confidence':0.9,'evidence_quote':'Rent'}]})
    body={'transaction_ids':[expenses['ids']['rent']],'method':'ai','consent':True,'provider':'openai','model':'synthetic-test'}
    assert client.post('/api/v1/expenses/suggestions',json=body).status_code==200
    monkeypatch.setattr(intelligence,'external_analysis',lambda *a,**k:{'suggestions':[{'transaction_id':str(uuid.uuid4()),'category_id':category['id'],'confidence':0.9,'evidence_quote':'Invented merchant'}]})
    assert client.post('/api/v1/expenses/suggestions',json=body).status_code==422


def test_budget_thresholds_idempotent_then_new_thresholds(client,expenses):
    body={'name':'Monthly GBP budget','currency':'GBP','amount':'400','thresholds':[50,75,90,100]}
    response=client.post('/api/v1/expenses/budgets',json=body)
    assert response.status_code==201,response.text
    budget=response.json();assert [a['threshold'] for a in budget['alerts']]==[50,75]
    assert client.post('/api/v1/expenses/budgets/check').json()['alerts_created']==0
    with session_scope() as db:add_tx(db,db.get(BankAccount,uuid.UUID(expenses['a']['id'])),'Additional rent',-120,date(2026,12,7))
    assert client.post('/api/v1/expenses/budgets/check').json()['alerts_created']==2
    assert client.post('/api/v1/expenses/budgets/check').json()['alerts_created']==0
    assert client.delete('/api/v1/expenses/budgets/'+budget['id']).json()['paused'] is True


@pytest.mark.parametrize('fmt',['csv','xlsx','pdf','html'])
def test_report_formats_and_source_filters(client,expenses,fmt):
    response=client.post('/api/v1/expenses/reports',json={'kind':'transactions','format':fmt,'filters':{**expenses['filters'],'currency':'GBP','account_id':expenses['a']['id']}})
    assert response.status_code==201,response.text
    report=response.json();file=client.get('/api/v1/expenses/reports/'+report['id']+'/download')
    assert file.status_code==200
    if fmt=='pdf':
        with fitz.open(stream=file.content,filetype='pdf') as doc:assert 'Expense Management' in ''.join(p.get_text() for p in doc)
    elif fmt=='xlsx':
        wb=load_workbook(io.BytesIO(file.content));assert 'Report scope' in wb.sheetnames
    elif fmt=='html':
        assert file.headers['content-type'].startswith('text/html') and 'attachment' in file.headers['content-disposition']
        assert file.text.startswith('<!doctype html>') and 'Expense Management' in file.text and 'Rent payment' in file.text and 'US Bank' not in file.text
        assert 'src="http' not in file.text and 'href="http' not in file.text  # self-contained: no external assets
    else:
        assert 'Rent payment' in file.text and 'US Bank' not in file.text and 'Pending debit' not in file.text
    assert report['parameters']['account_ids']==[expenses['a']['id']]


def make_report(client,e):
    response=client.post('/api/v1/expenses/reports',json={'kind':'monthly','format':'csv','filters':e['filters']})
    assert response.status_code==201,response.text
    return response.json()['id']


def test_public_share_link_preview_download_expiry_revocation_and_access_log(client,owner,expenses):
    report_id=make_report(client,expenses)
    preview=client.get(f'/api/v1/expenses/reports/{report_id}/preview')
    assert preview.status_code==200,preview.text
    assert preview.json()['preview']['metrics'][0]['currency']=='GBP' and preview.json()['preview']['transaction_count']>0
    # Links may be shared with anyone, including addresses that are not organisation users.
    body={'kind':'link','recipients':['external.person@example.org'],'confirm':True,'request_id':str(uuid.uuid4()),'expires_hours':1}
    response=client.post(f'/api/v1/expenses/reports/{report_id}/shares',json=body)
    assert response.status_code==201,response.text
    share=response.json();token=share['link'].split('#')[1]
    assert len(token)>40
    headers=client.headers.copy();client.headers.pop('Authorization')
    anonymous=client.post('/api/v1/expenses/shared/preview',json={'token':token})
    assert anonymous.status_code==200,anonymous.text
    assert anonymous.json()['preview']['title'].startswith('Expense Management') and 'sha256' not in anonymous.json()['report']['parameters'].get('preview_path','')
    assert client.post('/api/v1/expenses/shared/open',json={'token':token}).status_code==200
    assert client.post('/api/v1/expenses/shared/open',json={'token':'x'*50}).status_code==404
    # The dashboard-style link renders the animated HTML report inline, for a CSV report too, without any login.
    from app.core.config import get_settings
    assert share['view_link']==get_settings().public_app_url+'/api/v1/expenses/shared/view/'+token and share['link'].startswith('http')
    page=client.get('/api/v1/expenses/shared/view/'+token)
    assert page.status_code==200 and page.headers['content-type'].startswith('text/html') and 'content-disposition' not in page.headers
    assert page.text.startswith('<!doctype html>') and 'Expense Management' in page.text and "default-src 'none'" in page.headers['content-security-policy']
    assert client.get('/api/v1/expenses/shared/view/'+'y'*50).status_code==404
    client.headers.update(headers)
    assert client.get(f'/api/v1/expenses/reports/{report_id}/html').headers['content-type'].startswith('text/html')
    with session_scope() as db:
        row=db.get(ExpenseReportShare,uuid.UUID(share['id']))
        assert token not in str(row.__dict__)
        row.expires_at=datetime.now(UTC)-timedelta(seconds=1)
    assert client.post('/api/v1/expenses/shared/open',json={'token':token}).status_code==403
    history=client.get(f'/api/v1/expenses/reports/{report_id}/shares').json()
    events=history[0]['access_history']
    assert {a['outcome'] for a in events}=={'allowed','expired'} and {a['event'] for a in events}=={'preview','download','view'}
    assert any(a['user_id'] is None for a in events if a['outcome']=='allowed')
    assert client.delete('/api/v1/expenses/shares/'+share['id']).json()['revoked'] is True
    assert client.post('/api/v1/expenses/shared/open',json={'token':token}).status_code==403


def test_email_requires_confirmation_and_uses_existing_smtp_only_on_job(client,expenses,monkeypatch):
    from app.services import smtp,expense_reports
    report_id=make_report(client,expenses);sent=[]
    monkeypatch.setattr(smtp,'submit',lambda db,tenant,message,recipients,delivery_job:sent.append((message,recipients)))
    body={'kind':'email','recipients':['external@example.com'],'confirm':False,'request_id':str(uuid.uuid4())}
    assert client.post(f'/api/v1/expenses/reports/{report_id}/shares',json=body).status_code==422
    body['confirm']=True
    response=client.post(f'/api/v1/expenses/reports/{report_id}/shares',json=body)
    assert response.status_code==201 and not sent
    with session_scope() as db:
        share=db.get(ExpenseReportShare,uuid.UUID(response.json()['id']));job=db.get(AutomationJob,share.job_id)
        result=expense_reports.email_job(SimpleNamespace(db=db,job=job))
        assert result['status']=='accepted_by_smtp'
        assert sent[0][1]==['external@example.com']
        assert len(list(sent[0][0].iter_attachments()))==1
    repeat=client.post(f'/api/v1/expenses/reports/{report_id}/shares',json=body)
    assert repeat.json()['id']==response.json()['id']


def test_account_grants_and_read_only_role_cannot_mutate_or_download_wider_report(client,owner,expenses):
    report_id=make_report(client,expenses)
    with session_scope() as db:
        user=db.scalar(select(User).where(User.email=='owner@example.com'))
        user.preferences={'account_ids':[expenses['a']['id']]}
    assert client.get(f'/api/v1/expenses/reports/{report_id}/download').status_code==403
    value=facts(client,expenses)
    assert value['linked_accounts']==1 and all(c['account_id']==expenses['a']['id'] for c in value['coverage'])
    assert client.put(f"/api/v1/expenses/transactions/{expenses['ids']['groceries']}/review",json={'note':'Not permitted'}).status_code==404
    with session_scope() as db:
        user=db.scalar(select(User).where(User.email=='owner@example.com'));user.preferences={};user.role_id=db.scalar(select(Role.id).where(Role.code=='viewer',Role.tenant_id.is_(None)))
    assert client.get('/api/v1/expenses/facts',params=expenses['filters']).status_code==200
    assert client.post('/api/v1/expenses/categories',json={'name':'Unauthorised'}).status_code==403
    assert client.post('/api/v1/expenses/reports',json={'format':'csv','filters':expenses['filters']}).status_code==403


def test_recurring_subscription_anomaly_candidates_and_approved_statement(client,expenses):
    with session_scope() as db:
        a=db.get(BankAccount,uuid.UUID(expenses['a']['id']))
        for month in [10,11,12]:add_tx(db,a,'Netflix subscription',-15,date(2026,month,2))
        for number in [10,20,2000]:add_tx(db,a,'Additional expenditure '+str(number),-number,date(2026,12,8))
        st,_=register_statement(db,account=a,content=b'Date,Description,Debit,Credit,Balance\n2026-12-01,Approved,5,0,95\n',filename='approved.csv',source='upload',period_start=date(2026,12,1),period_end=date(2026,12,31))
        st.processing_status='processed';st.arithmetic_valid=True
        tx=add_tx(db,a,'Verified statement charge',-5,source='statement',statement_id=st.id)
    value=facts(client,expenses)
    assert any(r['description']=='Netflix subscription' and r['occurrences']==3 for r in value['recurring'])
    assert any(r['description']=='Additional expenditure 2000' for r in value['unusual_candidates'])
    assert next(c for c in value['coverage'] if c['account_id']==expenses['a']['id'])['complete_statement_coverage'] is True
    rows=client.get('/api/v1/expenses/transactions',params=expenses['filters']).json()['items']
    assert next(r for r in rows if r['id']==tx)['verified'] is True


def test_budget_name_change_does_not_repeat_unchanged_thresholds(client,expenses):
    body={'name':'Original budget','currency':'GBP','amount':'400','thresholds':[50,75,90,100]}
    result=client.post('/api/v1/expenses/budgets',json=body).json()
    revision=result['revision']
    result=client.put('/api/v1/expenses/budgets/'+result['id'],json={**body,'name':'Renamed budget'}).json()
    assert result['revision']==revision and len(result['alerts'])==2
    assert client.post('/api/v1/expenses/budgets/check').json()['alerts_created']==0


def test_budget_email_queues_and_respects_pause_before_smtp(client,expenses,monkeypatch):
    from app.services import smtp,expense_budgets
    sent=[];monkeypatch.setattr(smtp,'submit',lambda *a,**k:sent.append(True))
    response=client.post('/api/v1/expenses/budgets',json={'name':'Email budget','currency':'GBP','amount':'400','thresholds':[75],'email_enabled':True,'recipients':['finance@example.com']})
    assert response.status_code==201,response.text
    with session_scope() as db:
        alert=db.scalar(select(ExpenseBudgetAlert));job=db.get(AutomationJob,alert.job_id)
        assert job.job_type=='expense_budget_email' and not sent
        result=expense_budgets.email_job(SimpleNamespace(db=db,job=job))
        assert result['status']=='accepted_by_smtp' and sent
    client.delete('/api/v1/expenses/budgets/'+response.json()['id'])
    with session_scope() as db:
        job=db.scalar(select(AutomationJob).where(AutomationJob.job_type=='expense_budget_email'))
        assert 'skipped' in expense_budgets.email_job(SimpleNamespace(db=db,job=job))
    assert len(sent)==1


def test_tenant_isolation_denies_foreign_transactions_budgets_reports_and_share_tokens(client,owner,expenses):
    from app.models import Organization
    from app.services.seed import bootstrap_tenant
    from app.services.auth import _issue
    report_id=make_report(client,expenses)
    share=client.post(f'/api/v1/expenses/reports/{report_id}/shares',json={'kind':'link','recipients':['owner@example.com'],'confirm':True,'request_id':str(uuid.uuid4())}).json()
    token=share['link'].split('#')[1]
    budget=client.post('/api/v1/expenses/budgets',json={'name':'Private budget','currency':'GBP','amount':'400'}).json()
    with session_scope() as db:
        first=db.scalar(select(User).where(User.email=='owner@example.com'))
        org=Organization(name='Other tenant',slug='other-expense-tenant',reporting_currency='GBP',timezone='UTC',country_code='GB',demo_mode=False)
        db.add(org);db.flush();bootstrap_tenant(db,org.id)
        user=User(tenant_id=org.id,email='other@example.com',full_name='Other owner',password_hash=first.password_hash,role_id=first.role_id,is_active=True)
        db.add(user);db.flush();pair=_issue(db,user,uuid.uuid4(),'127.0.0.1','Synthetic test')
        access=pair.access_token
    client.headers['Authorization']='Bearer '+access
    assert client.get('/api/v1/expenses/facts',params=expenses['filters']).json()['linked_accounts']==0
    assert client.get('/api/v1/expenses/budgets').json()==[]
    assert client.get(f'/api/v1/expenses/reports/{report_id}/download').status_code==404
    assert client.put(f"/api/v1/expenses/transactions/{expenses['ids']['rent']}/review",json={'note':'Foreign attempt'}).status_code==404
    assert client.delete('/api/v1/expenses/budgets/'+budget['id']).status_code==404
    assert client.get(f'/api/v1/expenses/reports/{report_id}/preview').status_code==404
    # A valid link still opens for anyone (that is the point of sharing); tenant isolation protects everything else.
    assert client.post('/api/v1/expenses/shared/open',json={'token':token}).status_code==200


def test_formula_escaping_and_preview_keeps_raw_text_for_html_rendering(client,expenses):
    with session_scope() as db:
        a=db.get(BankAccount,uuid.UUID(expenses['a']['id']));add_tx(db,a,'=HYPERLINK("https://example.com")',-1,date(2026,12,8))
    report_id=make_report(client,expenses)
    response=client.get(f'/api/v1/expenses/reports/{report_id}/download')
    assert "'=HYPERLINK" in response.text
    details=client.get(f'/api/v1/expenses/reports/{report_id}/preview').json()['preview']['details']
    assert any(r['description']=='=HYPERLINK("https://example.com")' for r in details)
    share=client.post(f'/api/v1/expenses/reports/{report_id}/shares',json={'kind':'link','recipients':['owner@example.com'],'confirm':False,'request_id':str(uuid.uuid4())})
    assert share.status_code==422


def test_sandbox_provider_records_are_not_confirmed_and_transactions_are_paginated(client,expenses):
    with session_scope() as db:
        account=db.get(BankAccount,uuid.UUID(expenses['a']['id']))
        account.connection.environment='sandbox'
    result=facts(client,expenses,currency='GBP')
    assert Decimal(result['metrics'][0]['expenditure'])==200
    response=client.get('/api/v1/expenses/transactions',params={**expenses['filters'],'page':1,'page_size':2})
    assert response.status_code==200 and len(response.json()['items'])==2 and response.json()['pages']>1


def test_grounded_comparison_ai_needs_consent_and_cannot_invent_facts(client,expenses,monkeypatch):
    from app.services import intelligence
    calls=[]
    monkeypatch.setattr(intelligence,'config',lambda *_:{'provider':'openai','model':'synthetic','api_key':'not-real','external_processing_enabled':True})
    monkeypatch.setattr(intelligence,'external_analysis',lambda *a,**k:calls.append(k['facts']) or {'selected_ids':[k['facts'][0]['id']]})
    body={'filters':expenses['filters'],'provider':'openai','model':'synthetic','consent':False}
    assert client.post('/api/v1/expenses/comparison-insights',json=body).status_code==422 and not calls
    body['consent']=True;response=client.post('/api/v1/expenses/comparison-insights',json=body)
    assert response.status_code==200,response.text
    assert response.json()['insights'][0]['text']==calls[0][0]['text']
    monkeypatch.setattr(intelligence,'external_analysis',lambda *a,**k:{'selected_ids':['invented-fact']})
    assert client.post('/api/v1/expenses/comparison-insights',json=body).status_code==422


def test_budget_edit_preserves_explicit_account_scope(client,expenses):
    response=client.post('/api/v1/expenses/budgets',json={'name':'Bank scoped','currency':'GBP','amount':'400','bank_id':expenses['b']['institution']['id']})
    assert response.status_code==201 and response.json()['account_ids']==[expenses['b']['id']]
    before=response.json()
    response=client.put('/api/v1/expenses/budgets/'+before['id'],json={'name':'Renamed scope','currency':'GBP','amount':'400','account_ids':before['account_ids']})
    assert response.status_code==200 and response.json()['account_ids']==before['account_ids'] and response.json()['revision']==before['revision']


def test_account_budget_excludes_own_transfers_to_other_accessible_accounts(client,expenses):
    response=client.post('/api/v1/expenses/budgets',json={'name':'Main account budget','currency':'GBP','amount':'200','account_id':expenses['a']['id']})
    assert response.status_code==201,response.text
    assert Decimal(response.json()['actual'])==100
