"""Account-scoped bank-specific login setup. No synthetic selectors or live claims."""
import uuid
from datetime import UTC, datetime
from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from sqlalchemy import select
from app.api.deps import DB, Principal, require
from app.audit.service import record as audit
from app.core.crypto import encrypt_json, decrypt_json
from app.core.errors import ValidationFailed
from app.integrations.banks.login_catalog import BANKS, match_bank, find_portal
from app.models.system import SystemSetting
from app.services.banking import get_account, visible_institution

router=APIRouter(tags=["bank-login-setup"])

class LoginConfig(BaseModel):
    model_config=ConfigDict(extra="forbid")
    portal_id:str=Field(min_length=2,max_length=80)
    method:str=Field(min_length=2,max_length=30)
    fields:dict[str,SecretStr]=Field(default_factory=dict,max_length=10)
    save_password:bool=False


def bank_for_account(account):
    return match_bank(account.country_code,account.institution.name,account.institution.external_id)


def setting(db,account,lock=False):
    q=select(SystemSetting).where(SystemSetting.tenant_id==account.tenant_id,SystemSetting.key==f"bank_login_config:{account.id}")
    return db.scalar(q.with_for_update() if lock else q)


def context(account):
    return f"{account.tenant_id}:{account.id}:bank-login"


@router.get("/banks/login-catalog")
def catalog(db:DB,p:Principal=require("accounts:read"),country:str|None=None,institution_id:uuid.UUID|None=None,bank_name:str=""):
    if institution_id:
        institution=visible_institution(db,p.tenant_id,institution_id)
        bank=match_bank(institution.country_code,institution.name,institution.external_id)
        return [bank] if bank else []
    if bank_name:
        bank=match_bank(country or "",bank_name)
        return [bank] if bank else []
    return [b for b in BANKS if not country or b["country"]==country.upper()]


@router.get("/accounts/{account_id}/bank-login")
def get_login(account_id:uuid.UUID,db:DB,p:Principal=require("accounts:read")):
    account=get_account(db,p.tenant_id,account_id)
    bank=bank_for_account(account)
    row=setting(db,account)
    value=row.value if row else {}
    return {"bank":bank,"portal_id":value.get("portal_id"),"method":value.get("method"),
        "saved_fields":value.get("saved_fields",[]),"saved_at":value.get("saved_at"),"automatic_submission":False}


@router.put("/accounts/{account_id}/bank-login")
def save_login(account_id:uuid.UUID,body:LoginConfig,db:DB,p:Principal=require("connections:manage")):
    account=get_account(db,p.tenant_id,account_id)
    db.execute(select(type(account).id).where(type(account).id==account.id).with_for_update())
    bank=bank_for_account(account)
    portal=find_portal(bank,body.portal_id) if bank else None
    if not portal:
        raise ValidationFailed("Choose a login portal for this account's bank and country")
    if body.method not in {m["id"] for m in portal["methods"]}:
        raise ValidationFailed("Choose a login method supported by this bank portal")
    allowed={f["key"]:f for f in portal["fields"] if f["kind"]!="bank_only"}
    if body.method in ("qr","app"):
        allowed={}
    if set(body.fields)-set(allowed):
        raise ValidationFailed("These fields do not belong to the chosen bank login. OTP, token codes and PINs are entered only at the bank")
    incoming={key:value.get_secret_value() for key,value in body.fields.items()}
    for key,value in incoming.items():
        if len(value)>allowed[key]["max_length"]:
            raise ValidationFailed("A bank login field is too long")
        if value and allowed[key]["kind"]=="password" and not body.save_password:
            raise ValidationFailed("Confirm encrypted password saving before continuing")
    row=setting(db,account,lock=True)
    previous=row.value if row else {}
    # Keep saved values only for exactly the same portal, method and login URL.
    same=previous.get("portal_id")==portal["id"] and previous.get("method")==body.method and previous.get("login_url")==portal["login_url"]
    values=decrypt_json(previous["encrypted"],context(account)) if same and previous.get("encrypted") else {}
    identifiers={k for k,f in allowed.items() if f["kind"]!="password"}
    if any(v and k in identifiers and values.get(k)!=v.strip() for k,v in incoming.items()):
        values={k:v for k,v in values.items() if allowed.get(k,{}).get("kind")!="password"}
    for key,value in incoming.items():
        if value:
            values[key]=value if allowed[key]["kind"]=="password" else value.strip()
    values={k:v for k,v in values.items() if k in allowed}
    if values and any(f["required"] and not values.get(key) for key,f in allowed.items()):
        raise ValidationFailed("Complete all bank login identity fields, or leave all fields blank to save only the portal choice")
    if row is None:
        row=SystemSetting(tenant_id=p.tenant_id,key=f"bank_login_config:{account.id}")
        db.add(row)
    from app.integrations.banks.profiles import find_profile
    profile_scope=find_profile(db,p.tenant_id,portal["browser_profile_key"]).credential_scope if portal["kind"]=="web" else None
    row.value={"profile_scope":profile_scope,"portal_id":portal["id"],"method":body.method,"login_url":portal["login_url"],
        "saved_fields":sorted(values),"saved_at":datetime.now(UTC).isoformat(),"encrypted":encrypt_json(values,context(account))}
    row.updated_by=p.user_id
    account.browser_identifier_encrypted=None
    account.browser_profile_key=portal["browser_profile_key"] if portal["kind"]=="web" else None
    # QR preference uses the existing worker's explicit QR branch; no secret is in a job payload.
    from app.services.monitoring import settings_for,save_settings
    monitoring=settings_for(db,account).model_copy(update={"bank_login_method":"qr" if body.method=="qr" else "password"})
    save_settings(db,account,monitoring,p.user_id)
    audit(db,action="bank_login.setup.save",tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=account.id,
        meta={"bank_code":bank["code"],"portal_id":portal["id"],"method":body.method,"field_keys":sorted(values)})
    return {"saved":True,"portal_id":portal["id"],"method":body.method,"saved_fields":sorted(values),"automatic_submission":False}


@router.delete("/accounts/{account_id}/bank-login")
def forget_login(account_id:uuid.UUID,db:DB,p:Principal=require("connections:manage")):
    account=get_account(db,p.tenant_id,account_id)
    db.execute(select(type(account).id).where(type(account).id==account.id).with_for_update())
    row=setting(db,account,lock=True)
    if row:
        db.delete(row)
    account.browser_identifier_encrypted=None
    account.browser_profile_key=None
    audit(db,action="bank_login.setup.forget",tenant_id=p.tenant_id,actor_user_id=p.user_id,entity_id=account.id)
    return {"saved":False}


@router.post("/accounts/{account_id}/bank-login/open",status_code=202)
def open_login(account_id:uuid.UUID,db:DB,p:Principal=require("connections:manage")):
    account=get_account(db,p.tenant_id,account_id)
    row=setting(db,account)
    bank=bank_for_account(account)
    portal=find_portal(bank,row.value.get("portal_id")) if bank and row else None
    if not portal:
        raise ValidationFailed("Save this account's bank login choice first")
    if portal["kind"]!="web":
        raise ValidationFailed("Use this bank's official mobile app; a browser login has not been verified")
    from app.api.routes.browser_banking import start_browser,BrowserStart
    return start_browser(account_id,BrowserStart(profile_key=portal["browser_profile_key"],login_only=True,qr_login=row.value.get("method")=="qr"),db,p)
