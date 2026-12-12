import uuid
from datetime import UTC, datetime
import pytest
from cryptography.exceptions import InvalidTag
from sqlalchemy import select
from app.database.session import session_scope
from app.core.crypto import decrypt_json
from app.models import BankAccount
from app.models.system import SystemSetting
from app.integrations.banks.login_catalog import BANKS,browser_profiles
from app.integrations.banks.uae import UAE_BANKS


def account(client,name='Emirates NBD (ENBD)',number='AE1234567890123456'):
    response=client.post('/api/v1/institutions',json={'name':name,'country_code':'AE'})
    assert response.status_code==201,response.text
    response=client.post('/api/v1/accounts',json={'institution_id':response.json()['id'],'nickname':'Synthetic catalog account','country_code':'AE','currency':'AED','account_type':'current','account_number':number})
    assert response.status_code==201,response.text
    return response.json()


def test_all_14_banks_have_sourced_distinct_portal_specs(client,owner):
    assert {b['code'] for b in BANKS}=={code for code,_ in UAE_BANKS}
    profiles=browser_profiles()
    assert len({p.key for p in profiles})==len(profiles)
    assert all(not p.retrieval_supported and not p.public()['capabilities']['saved_login'] for p in profiles)
    response=client.get('/api/v1/banks/login-catalog',params={'country':'AE'})
    assert response.status_code==200 and len(response.json())==14
    assert client.get('/api/v1/banks/login-catalog',params={'country':'IN'}).json()==[]
    for b in response.json():
        for p in b['portals']:
            assert p['sources'] and p['checked_on']=='2026-12-12' and p['automatic_submission'] is False
            assert len({f['key'] for f in p['fields']})==len(p['fields'])
    hsbc=next(b for b in response.json() if b['code']=='hsbc')
    assert not any(f['kind']=='password' for p in hsbc['portals'] for f in p['fields'])


def test_account_login_encryption_secret_privacy_and_identity_change(client,owner):
    a=account(client)
    url=f"/api/v1/accounts/{a['id']}/bank-login"
    fields={'subscriber_id':'SYNTHETIC-SUB','user_id':'SYNTHETIC-USER','password':'SYNTHETIC-SECRET'}
    body={'portal_id':'enbd_business','method':'password','fields':fields,'save_password':True}
    response=client.put(url,json=body)
    assert response.status_code==200,response.text
    assert 'SYNTHETIC' not in response.text
    response=client.get(url)
    assert response.json()['saved_fields']==['password','subscriber_id','user_id']
    assert 'SYNTHETIC' not in response.text
    with session_scope() as db:
        row=db.scalar(select(SystemSetting).where(SystemSetting.key==f"bank_login_config:{a['id']}"))
        assert 'SYNTHETIC' not in str(row.value)
        acc=db.get(BankAccount,uuid.UUID(a['id']))
        assert decrypt_json(row.value['encrypted'],f'{acc.tenant_id}:{acc.id}:bank-login')==fields
        with pytest.raises(InvalidTag):
            decrypt_json(row.value['encrypted'],f'{acc.tenant_id}:{uuid.uuid4()}:bank-login')
    response=client.put(url,json={**body,'fields':{'user_id':'DIFFERENT-USER'},'save_password':False})
    assert response.status_code==200 and 'password' not in response.json()['saved_fields']
    assert client.delete(url).status_code==200
    assert client.get(url).json()['saved_fields']==[]


def test_wrong_bank_portal_and_transient_secrets_are_rejected(client,owner):
    a=account(client,'Commercial Bank of Dubai (CBD)')
    url=f"/api/v1/accounts/{a['id']}/bank-login"
    assert client.put(url,json={'portal_id':'enbd_business','method':'password'}).status_code==422
    assert client.put(url,json={'portal_id':'cbd_business','method':'token','fields':{'token':'123456'}}).status_code==422
    assert client.put(url,json={'portal_id':'cbd_personal','method':'password','fields':{'password':'SYNTHETIC-SECRET'}}).status_code==422
    assert client.put(url,json={'portal_id':'cbd_personal','method':'qr'}).status_code==422


def test_portal_switch_and_qr_clear_old_credentials_without_opening_bank(client,owner):
    a=account(client,'Wio Bank PJSC')
    url=f"/api/v1/accounts/{a['id']}/bank-login"
    body={'portal_id':'wio_business','method':'password','fields':{'email':'synthetic@example.test','password':'SYNTHETIC-SECRET'},'save_password':True}
    assert client.put(url,json=body).status_code==200
    response=client.put(url,json={'portal_id':'wio_business','method':'qr'})
    assert response.status_code==200 and response.json()['saved_fields']==[]
    assert client.put(url,json={'portal_id':'wio_business','method':'qr','fields':{'password':'SYNTHETIC-SECRET'},'save_password':True}).status_code==422
    assert client.put(url,json={'portal_id':'wio_personal','method':'app'}).status_code==200
    assert client.post(url+'/open').status_code==422
    assert client.get(f"/api/v1/accounts/{a['id']}/browser").json()['profile_key'] is None


def test_open_uses_saved_portal_with_no_secrets_in_request(client,owner,monkeypatch):
    from app.api.routes import browser_banking
    a=account(client)
    url=f"/api/v1/accounts/{a['id']}/bank-login"
    assert client.put(url,json={'portal_id':'enbd_business','method':'password','fields':{'subscriber_id':'SUB','user_id':'USER','password':'SYNTHETIC-SECRET'},'save_password':True}).status_code==200
    calls=[]
    monkeypatch.setattr(browser_banking,'start_browser',lambda account_id,body,db,p:calls.append(body) or {'job_id':str(uuid.uuid4()),'status':'queued'})
    response=client.post(url+'/open')
    assert response.status_code==202,response.text
    assert calls[0].profile_key=='ae_enbd_business' and calls[0].login_only is True
    assert 'SYNTHETIC' not in str(calls[0]) and calls[0].customer_id is None


def test_reviewed_adapter_receives_only_its_own_account_fields(client,owner,monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import Mock
    from app.integrations.banks.login_catalog import browser_profiles
    from app.automation import browser_jobs
    from app.models.automation import AutomationJob
    a=account(client)
    profile=next(p for p in browser_profiles() if p.key=='ae_enbd_business').model_copy(update={
        'login_fields_reviewed':True,'customer_id_selector':'#synthetic-user','password_selector':'#synthetic-password',
        'submit_selector':'#synthetic-login','login_extra_selectors':{'subscriber_id':'#synthetic-subscriber'}})
    assert client.put('/api/v1/banks/browser-profiles/ae_enbd_business',json=profile.model_dump(mode='json')).status_code==200
    url=f"/api/v1/accounts/{a['id']}/bank-login"
    assert client.put(url,json={'portal_id':'enbd_business','method':'password','fields':{'subscriber_id':'SYNTHETIC-SUB','user_id':'SYNTHETIC-USER','password':'SYNTHETIC-SECRET'},'save_password':True}).status_code==200
    calls=[]
    monkeypatch.setattr(browser_jobs,'retrieve',lambda *args,**kwargs:calls.append(kwargs) or [])
    with session_scope() as db:
        acc=db.get(BankAccount,uuid.UUID(a['id']))
        job=AutomationJob(tenant_id=acc.tenant_id,account_id=acc.id,job_type='open_bank_login',status='running',trigger='manual',run_after=datetime.now(UTC),payload={'profile_key':'ae_enbd_business'},result={})
        db.add(job);db.flush()
        browser_jobs.browser_collect(SimpleNamespace(db=db,job=job,progress=Mock()),login_only=True)
        assert calls[-1]['customer_id']=='SYNTHETIC-USER'
        assert calls[-1]['password']=='SYNTHETIC-SECRET'
        assert calls[-1]['extra_credentials']=={'subscriber_id':'SYNTHETIC-SUB'}
        assert 'SYNTHETIC' not in str(job.payload)
        # Selector changes invalidate the saved profile scope until setup is saved again.
        modified=profile.model_copy(update={'password_selector':'#changed-password'})
        monkeypatch.setattr(browser_jobs,'find_profile',lambda *args:modified)
        browser_jobs.browser_collect(SimpleNamespace(db=db,job=job,progress=Mock()),login_only=True)
        assert calls[-1]['password']=='' and calls[-1]['extra_credentials']=={}
