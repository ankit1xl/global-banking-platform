import hashlib
import json
import uuid
from email.message import EmailMessage
from sqlalchemy import select
from app.database.session import session_scope
from app.integrations.banks.branding import CODES, LOGO_DIR, logo_path
from app.models import BankAccount, Institution
from app.notifications.evidence import attach_bank_logo
from tests.test_automation_first import _hdfc_manual_account


def test_all_14_bundled_logos_are_local_validated_and_publicly_served(client, owner):
    assert len(CODES) == 14
    manifest = json.loads((LOGO_DIR / "sources.json").read_text())
    for code in CODES:
        response = client.get(f"/api/v1/banks/branding/{code}/logo")
        assert (
            response.status_code == 200
            and response.headers["content-type"] == "image/png"
        )
        assert response.content.startswith(b"\x89PNG\r\n\x1a\n")
        assert hashlib.sha256(response.content).hexdigest() == manifest[code]["sha256"]
    assert logo_path("../.env") is None
    banks = client.get(
        "/api/v1/institutions", params={"country": "AE", "page_size": 100, "include_demo": False}
    ).json()["items"]
    assert len(banks) == 14
    assert all(bank["logo_url"].startswith("/api/v1/banks/branding/") for bank in banks)


def test_builtin_logo_embeds_in_email_without_an_uploaded_override(client, owner):
    account_id = uuid.UUID(_hdfc_manual_account(client)["id"])
    with session_scope() as db:
        account = db.get(BankAccount, account_id)
        bank = db.scalar(
            select(Institution).where(Institution.external_id == "directory:AE:adcb")
        )
        account.institution = bank
        message = EmailMessage()
        message.set_content("Synthetic only")
        message.add_alternative("<body><!--bank-logo--></body>", subtype="html")
        assert attach_bank_logo(db, account, message)
        assert any(p.get("Content-ID") == "<bank-brand-logo>" for p in message.walk())
        db.rollback()


def test_known_bank_profile_is_assigned_without_entering_a_login_url(client, owner):
    account_id = uuid.UUID(_hdfc_manual_account(client)["id"])
    with session_scope() as db:
        assert db.get(BankAccount, account_id).browser_profile_key == "hdfc_bank"
    status = client.get(f"/api/v1/accounts/{account_id}/browser").json()
    assert status["profile_key"] == "hdfc_bank"
