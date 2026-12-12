from __future__ import annotations

import uuid

from fastapi import APIRouter, Query, Response, File, UploadFile
from sqlalchemy import case, func, or_, select

from app.api import serializers as S
from app.api.deps import DB, Principal, require
from app.audit.service import record as audit
from app.core.config import get_settings
from app.core.errors import NotFound, ValidationFailed
from app.integrations.base.adapter import Capability, ProviderError
from app.integrations.registry import get_adapter
from app.models.banking import BankAccount, BankProvider, Country, Institution
from app.schemas.requests import InstitutionCreate

router = APIRouter(tags=["institutions"])


@router.get("/banks/branding/{code}/logo", include_in_schema=False)
def bundled_bank_logo(code: str):
    from fastapi.responses import FileResponse
    from app.integrations.banks.branding import logo_path
    path = logo_path(code)
    if path is None:
        raise NotFound("Bank logo not found")
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff"})


@router.put("/institutions/{institution_id}/logo")
async def bank_logo(institution_id: uuid.UUID, db: DB, file: UploadFile = File(...), p: Principal = require("accounts:write")):
    import base64
    import fitz
    from app.models.system import SystemSetting
    from app.services.banking import visible_institution
    visible_institution(db, p.tenant_id, institution_id)
    content = await file.read(1024*1024+1)
    if len(content) > 1024*1024 or not content.startswith(b'\x89PNG\r\n\x1a\n'):
        raise ValidationFailed("Choose a PNG bank logo smaller than 1 MB")
    try:
        pix = fitz.Pixmap(content)
        if pix.width > 2000 or pix.height > 2000:
            raise ValueError("Logo is too large")
    except (ValueError, RuntimeError):
        raise ValidationFailed("Choose a valid PNG logo no larger than 2000 x 2000 pixels") from None
    key = f"bank_logo:{institution_id}"
    row = db.scalar(select(SystemSetting).where(SystemSetting.tenant_id == p.tenant_id, SystemSetting.key == key))
    if row is None:
        row = SystemSetting(tenant_id=p.tenant_id, key=key)
        db.add(row)
    row.value = {"png": base64.b64encode(content).decode('ascii')}
    row.updated_by = p.user_id
    audit(db, action="institution.logo.update", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_id=institution_id)
    return {"saved": True}


@router.get("/countries")
def countries(db: DB, p: Principal = require("accounts:read")) -> list[dict]:
    return [{"code": c.code, "name": c.name, "default_currency": c.default_currency, "region": c.region,
             "open_banking_framework": c.open_banking_framework}
            for c in db.scalars(select(Country).order_by(Country.name))]


@router.get("/banks/providers", summary="Integration provider catalogue with real capability/status metadata")
def providers(db: DB, p: Principal = require("accounts:read")) -> list[dict]:
    q = select(BankProvider).order_by(BankProvider.provider_type, BankProvider.name)
    items = [S.provider(x) for x in db.scalars(q)]
    s = get_settings()
    configured = {"plaid": bool(s.plaid_client_id and s.plaid_secret),
                  "gocardless_bad": bool(s.gocardless_secret_id and s.gocardless_secret_key),
                  "india_account_aggregator": bool(s.setu_aa_client_id and s.setu_aa_client_secret and s.setu_aa_product_instance_id),
                  "browser_automation": s.browser_automation_enabled,
                  "manual_upload": True, "demo": s.demo_allowed}
    for it in items:
        it["configured"] = configured.get(it["code"], False)
    return items


@router.get("/institutions")
def list_institutions(db: DB, p: Principal = require("accounts:read"), country: str | None = None,
                      provider: str | None = None, q: str | None = Query(default=None, max_length=100),
                      method: str | None = None, availability: str | None = None,
                      currency: str | None = None, has_accounts: bool | None = None,
                      include_demo: bool = True, page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200)
                      ) -> dict:
    base = (select(Institution).join(BankProvider, BankProvider.id == Institution.provider_id)
            .where(Institution.deleted_at.is_(None),
                   or_(Institution.tenant_id.is_(None), Institution.tenant_id == p.tenant_id)))
    if country:
        base = base.where(Institution.country_code == country.upper())
    if provider:
        base = base.where(BankProvider.code == provider)
    if q:
        base = base.where(Institution.name.ilike(f"%{q}%"))
    if not include_demo or not get_settings().demo_allowed:
        base = base.where(Institution.is_demo.is_(False))
    rows = db.scalars(base.order_by(case((Institution.country_code == "AE", 0), else_=1), Institution.name)).all()
    counts = dict(db.execute(select(BankAccount.institution_id, func.count()).where(
        BankAccount.tenant_id == p.tenant_id, BankAccount.deleted_at.is_(None)).group_by(BankAccount.institution_id)
    ).all())
    from app.integrations.methods import methods_for
    from app.models.system import SystemSetting
    details = {row.key: row.value for row in db.scalars(select(SystemSetting).where(
        SystemSetting.tenant_id == p.tenant_id,
        SystemSetting.key.in_([f"bank_details:{bank.id}" for bank in rows])))}
    items = []
    for institution in rows:
        if currency and currency.upper() not in (institution.supported_currencies or []):
            continue
        if has_accounts is not None and bool(counts.get(institution.id, 0)) != has_accounts:
            continue
        options = methods_for(db, country_code=institution.country_code, institution=institution)
        ready = [option for option in options if option["available"]]
        status = ("Available" if any(o.get("automatic") and o.get("integration_status") == "production_verified" for o in ready)
            else "Configured" if any(o.get("automatic") for o in ready)
            else "Manual Statements" if any(o["method"] == "manual_statement_import" for o in ready)
            else "Pending Verification" if any(o.get("integration_status") == "implemented_unverified" for o in options)
            else "Planned" if any(o.get("integration_status") == "planned" for o in options) else "Unavailable")
        if method and not any(o["method"] == method and o["available"] for o in options):
            continue
        if availability and status != availability:
            continue
        items.append({**S.institution(institution), **details.get(f"bank_details:{institution.id}", {}), "account_count": counts.get(institution.id, 0), "connection_status": status,
            "connection_methods": [{"method": o["method"], "label": o["label"], "available": o["available"], "reason": o["reason"]} for o in options]})
    return S.page(items[(page-1)*page_size:page*page_size], len(items), page, page_size)


@router.post("/institutions", status_code=201, summary="Add a bank that is accessed by statement upload")
def create_institution(body: InstitutionCreate, db: DB, p: Principal = require("accounts:write")) -> dict:
    if db.get(Country, body.country_code) is None:
        raise ValidationFailed("Unknown country")
    manual = db.scalar(select(BankProvider).where(BankProvider.code == "manual_upload"))
    ext = f"custom:{uuid.uuid4().hex[:12]}"
    inst = Institution(tenant_id=p.tenant_id, provider_id=manual.id, country_code=body.country_code, name=body.name,
                       external_id=ext, bic=body.bic, supported_currencies=body.supported_currencies,
                       supports_statements=True)
    db.add(inst)
    db.flush()
    db.refresh(inst)
    from app.models.system import SystemSetting
    details = body.model_dump(include={"website", "notes"}, mode="json")
    db.add(SystemSetting(tenant_id=p.tenant_id, key=f"bank_details:{inst.id}", value=details, updated_by=p.user_id))
    audit(db, action="institution.create", tenant_id=p.tenant_id, actor_user_id=p.user_id,
          entity_type="institution", entity_id=inst.id, after={"name": inst.name, "country": inst.country_code})
    return {**S.institution(inst), **details}


@router.delete("/institutions/{institution_id}", status_code=204, response_class=Response, response_model=None)
def delete_institution(institution_id: uuid.UUID, db: DB, p: Principal = require("accounts:write")) -> None:
    inst = db.scalar(select(Institution).where(Institution.id == institution_id, Institution.tenant_id == p.tenant_id))
    if inst is None:
        raise NotFound("Custom institution not found")
    if db.scalar(select(func.count()).where(BankAccount.institution_id == inst.id, BankAccount.deleted_at.is_(None))):
        raise ValidationFailed("Institution still has accounts")
    from datetime import UTC, datetime
    inst.deleted_at = datetime.now(UTC)
    audit(db, action="institution.delete", tenant_id=p.tenant_id, actor_user_id=p.user_id, entity_type="institution",
          entity_id=inst.id)


@router.post("/institutions/sync", summary="Import institution list from a configured provider")
def sync_institutions(db: DB, provider: str, country: str, p: Principal = require("connections:manage")) -> dict:
    prov = db.scalar(select(BankProvider).where(BankProvider.code == provider))
    if prov is None:
        raise NotFound("Provider not found")
    adapter = get_adapter(provider)
    if not adapter.supports(Capability.INSTITUTIONS):
        raise ValidationFailed("Provider does not publish an institution list")
    try:
        items = adapter.get_institutions(country.upper())
    except ProviderError as exc:
        raise ValidationFailed(str(exc), code=exc.code) from exc
    created = 0
    for it in items:
        # Rows already in the shared catalogue or already imported by this organisation are kept as they are.
        exists = db.scalar(select(Institution.id).where(Institution.provider_id == prov.id,
                                                        Institution.external_id == it.external_id,
                                                        or_(Institution.tenant_id.is_(None), Institution.tenant_id == p.tenant_id)))
        if exists:
            continue
        if db.get(Country, it.country_code) is None:
            continue
        db.add(Institution(tenant_id=p.tenant_id, provider_id=prov.id, country_code=it.country_code, name=it.name,
                           external_id=it.external_id, bic=it.bic, logo_url=it.logo_url,
                           supported_currencies=it.currencies, supports_balances=it.supports_balances,
                           supports_transactions=it.supports_transactions, supports_statements=it.supports_statements,
                           is_demo=prov.is_demo))
        created += 1
    audit(db, action="institution.sync", tenant_id=p.tenant_id, actor_user_id=p.user_id,
          meta={"provider": provider, "country": country, "created": created})
    return {"fetched": len(items), "created": created}
