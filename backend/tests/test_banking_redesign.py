import uuid
from datetime import UTC, datetime
from decimal import Decimal
from unittest.mock import patch

from sqlalchemy import func, select

from app.database.session import session_scope
from app.models import (
    BankAccount,
    Institution,
    Notification,
    StatementAnalysis,
    Transaction,
)
from app.services.seed import seed_reference_data
from app.workers.worker import run_pending_once
from tests.test_automation_first import _hdfc_manual_account


CSV = b"Date,Description,Reference,Debit,Credit,Balance\n01/12/2026,Opening balance,,,,100.00\n02/12/2026,Receipt,R1,,50.00,150.00\n03/12/2026,Purchase,P1,20.00,,130.00\n04/12/2026,Closing balance,,,,130.00\n"


def test_uae_directory_seed_is_idempotent_and_does_not_create_accounts(client, owner):
    with session_scope() as db:
        seed_reference_data(db)
        seed_reference_data(db)
        assert (
            db.scalar(
                select(func.count())
                .select_from(Institution)
                .where(Institution.external_id.like("directory:AE:%"))
            )
            == 14
        )
        assert db.scalar(select(func.count()).select_from(BankAccount)) == 0
    response = client.get(
        "/api/v1/institutions", params={"country": "AE", "include_demo": False}
    ).json()
    assert len(response["items"]) == 14
    assert all(
        i["provider"]["code"] == "manual_upload" and i["account_count"] == 0
        for i in response["items"]
    )
    assert all(
        not i["supported_currencies"] and not i["supports_balances"]
        for i in response["items"]
    )


def test_notification_bulk_is_limited_to_current_user_and_tenant(client, owner):
    me = client.get("/api/v1/auth/me").json()
    with session_scope() as db:
        own = Notification(
            tenant_id=uuid.UUID(me["tenant_id"]),
            user_id=uuid.UUID(me["user"]["id"]),
            type="job_failed",
            severity="warning",
            title="My failure",
        )
        other = Notification(
            tenant_id=uuid.UUID(me["tenant_id"]),
            user_id=uuid.uuid4(),
            type="job_failed",
            severity="warning",
            title="Other failure",
        )
        # Notification.user_id is a real FK; create a second user through the authorised API.
    created = client.post(
        "/api/v1/users",
        json={
            "email": "second@example.com",
            "full_name": "Second User",
            "password": "Sup3rSecretPassw0rd",
            "role": "viewer",
        },
    )
    assert created.status_code == 201
    with session_scope() as db:
        other.user_id = uuid.UUID(created.json()["id"])
        db.add_all([own, other])
        db.flush()
        ids = [str(own.id), str(other.id)]
    assert (
        client.post(
            "/api/v1/notification-inbox/bulk", json={"action": "read", "ids": ids}
        ).json()["affected"]
        == 1
    )
    assert (
        client.get(
            "/api/v1/notification-inbox", params={"read": "read", "search": "failure"}
        ).json()["total"]
        == 1
    )
    assert (
        client.post(
            "/api/v1/notification-inbox/bulk",
            json={
                "action": "delete",
                "all_matching": True,
                "filters": {"search": "failure"},
            },
        ).json()["affected"]
        == 1
    )
    with session_scope() as db:
        assert db.get(Notification, uuid.UUID(ids[1])) is not None


def test_local_analysis_has_no_external_transfer_and_needs_approval(client, owner):
    account = _hdfc_manual_account(client)
    with patch(
        "app.services.intelligence.external_analysis",
        side_effect=AssertionError("No external AI without consent"),
    ):
        response = client.post(
            "/api/v1/statement-intelligence/upload",
            data={"account_id": account["id"]},
            files={"file": ("statement.csv", CSV, "text/csv")},
        )
        assert response.status_code == 202, response.text
        analysis_id = response.json()["id"]
        assert run_pending_once() >= 1
    response = client.get(f"/api/v1/statement-intelligence/{analysis_id}").json()
    assert response["status"] == "needs_review"
    assert response["result"]["ai_used"] is False
    assert len(response["result"]["rows"]) == 2
    with session_scope() as db:
        assert db.scalar(select(func.count()).select_from(Transaction)) == 0
    body = {
        "currency": "INR",
        "opening_balance": "100",
        "closing_balance": "130",
        "period_start": "2026-12-01",
        "period_end": "2026-12-04",
        "account_confirmed": True,
        "review_note": "Checked against original",
        "rows": [
            {
                "booking_date": "2026-12-02",
                "description": "Receipt",
                "reference": "R1",
                "debit": "0",
                "credit": "50",
                "running_balance": "150",
            },
            {
                "booking_date": "2026-12-03",
                "description": "Purchase",
                "reference": "P1",
                "debit": "20",
                "credit": "0",
                "running_balance": "130",
            },
        ],
    }
    assert (
        client.post(
            f"/api/v1/statement-intelligence/{analysis_id}/review",
            json={**body, "closing_balance": "999"},
        ).status_code
        == 422
    )
    approved = client.post(
        f"/api/v1/statement-intelligence/{analysis_id}/review", json=body
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["inserted"] == 2
    assert (
        client.post(
            f"/api/v1/statement-intelligence/{analysis_id}/review", json=body
        ).status_code
        == 409
    )
    with session_scope() as db:
        assert db.get(StatementAnalysis, uuid.UUID(analysis_id)).status == "approved"
        assert db.scalar(select(func.count()).select_from(Transaction)) == 2


def test_ai_unavailable_is_explicit_and_setting_keys_are_writeonly(client, owner):
    account = _hdfc_manual_account(client)
    cfg = client.get("/api/v1/statement-intelligence/configuration").json()
    assert cfg["configured"] is False and cfg["provider"] == "disabled"
    assert (
        client.post(
            "/api/v1/statement-intelligence/upload",
            data={"account_id": account["id"], "external_consent": "true"},
            files={"file": ("a.csv", CSV)},
        ).status_code
        == 422
    )
    assert (
        client.put(
            "/api/v1/statement-intelligence/configuration",
            json={
                "provider": "openai",
                "model": "chosen-model",
                "api_key": "TEST-ONLY-KEY",
                "external_processing_enabled": True,
            },
        ).status_code
        == 200
    )
    assert (
        "TEST-ONLY-KEY"
        not in client.get("/api/v1/statement-intelligence/configuration").text
    )
    assert (
        "api_key"
        not in client.get("/api/v1/statement-intelligence/configuration").json()
    )
    stale_consent = client.post(
        "/api/v1/statement-intelligence/upload",
        data={
            "account_id": account["id"],
            "external_consent": "true",
            "consent_provider": "anthropic",
            "consent_model": "old-model",
        },
        files={"file": ("a.csv", CSV)},
    )
    assert stale_consent.status_code == 422
    assert "changed" in stale_consent.json()["error"]["message"]
    with session_scope() as db:
        assert db.scalar(select(func.count()).select_from(StatementAnalysis)) == 0


def test_workbench_separates_currencies_and_uses_real_dated_balances(client, owner):
    account = _hdfc_manual_account(client)
    from app.balances.service import record_snapshot

    with session_scope() as db:
        a = db.get(BankAccount, uuid.UUID(account["id"]))
        record_snapshot(
            db,
            account=a,
            balance_type="current",
            amount=Decimal("123.45"),
            currency=a.currency,
            source="provider",
            as_of=datetime.now(UTC),
        )
    response = client.get("/api/v1/financial-workbench").json()
    assert response["balance_totals"] == {"INR": "123.4500"}
    assert response["metrics"] == []
    assert len(response["history"]) == 1
    assert (
        client.get("/api/v1/financial-workbench", params={"currency": "AED"}).json()[
            "balance_totals"
        ]
        == {}
    )
    assert (
        client.get(
            "/api/v1/financial-workbench",
            params={"date_from": "2026-12-10", "date_to": "2026-12-01"},
        ).status_code
        == 422
    )


def test_image_validation_and_low_confidence_are_not_fake_ai_success(client, owner):
    account = _hdfc_manual_account(client)
    assert (
        client.post(
            "/api/v1/statement-intelligence/upload",
            data={"account_id": account["id"]},
            files={"file": ("fake.png", b"not an image")},
        ).status_code
        == 422
    )
    import fitz

    doc = fitz.open()
    doc.new_page()
    image = doc[0].get_pixmap().tobytes("png")
    doc.close()
    response = client.post(
        "/api/v1/statement-intelligence/upload",
        data={"account_id": account["id"]},
        files={"file": ("blank.png", image, "image/png")},
    )
    assert response.status_code == 202
    run_pending_once()
    analysed = client.get(
        f"/api/v1/statement-intelligence/{response.json()['id']}"
    ).json()
    assert analysed["status"] in ("needs_ocr", "needs_review")
    assert not analysed["result"].get("rows")
    with session_scope() as db:
        assert db.scalar(select(func.count()).select_from(Transaction)) == 0


def test_default_alerts_suppress_unchanged_breach_and_email_off_cancels_pending(
    client, owner
):
    from app.automation.queue import enqueue
    from app.balances.service import check_low_balance, record_snapshot
    from app.models import AutomationJob
    from app.services.monitoring import MonitoringSettings, save_settings

    account = _hdfc_manual_account(client)
    with session_scope() as db:
        bank = db.get(BankAccount, uuid.UUID(account["id"]))
        bank.low_balance_threshold = Decimal("100")
        cfg = MonitoringSettings(
            email_enabled=True, recipients=["synthetic@example.com"]
        )
        assert cfg.repeat_notifications is False
        save_settings(db, bank, cfg, None)
        warnings = []
        for number in range(2):
            record_snapshot(
                db,
                account=bank,
                balance_type="available",
                amount=Decimal("80"),
                currency="INR",
                source="provider",
                as_of=datetime.now(UTC),
            )
            run, _ = enqueue(
                db,
                tenant_id=bank.tenant_id,
                account_id=bank.id,
                job_type="open_bank_login",
                idempotency_key=f"default-policy-run:{number}",
            )
            run.status = "succeeded"
            warning = check_low_balance(db, bank, run_job_id=run.id)
            assert warning is not None
            warnings.append(warning.id)
        assert warnings[0] == warnings[1]
        assert (
            len(
                list(
                    db.scalars(
                        select(AutomationJob).where(
                            AutomationJob.job_type == "balance_email"
                        )
                    )
                )
            )
            == 1
        )
    response = client.patch(
        f"/api/v1/accounts/{account['id']}", json={"email_notifications_enabled": False}
    )
    assert response.status_code == 200, response.text
    with session_scope() as db:
        warning = db.get(AutomationJob, warnings[0])
        assert warning.status == "cancelled" and warning.cancel_requested
        bank = db.get(BankAccount, uuid.UUID(account["id"]))
        check_low_balance(db, bank)
        assert not list(
            db.scalars(
                select(AutomationJob).where(
                    AutomationJob.job_type == "balance_email",
                    AutomationJob.status == "queued",
                )
            )
        )


def test_ai_cannot_invent_financial_fact_references():
    import pytest
    from unittest.mock import MagicMock
    from app.core.errors import ValidationFailed
    from app.services.intelligence import external_analysis

    transport = MagicMock()
    transport.__enter__.return_value = transport
    transport.post.return_value.json.return_value = {
        "choices": [{"message": {"content": '{"selected_ids":["invented-profit"]}'}}]
    }
    with patch("app.services.intelligence.httpx.Client", return_value=transport):
        with pytest.raises(ValidationFailed):
            external_analysis(
                {
                    "provider": "openai",
                    "model": "synthetic-model",
                    "api_key": "test-only",
                },
                [],
                facts=[
                    {
                        "id": "flow:INR",
                        "text": "INR 10 credits",
                        "source": "stored transaction",
                    }
                ],
            )


def test_document_and_workbench_cannot_cross_organisation_boundaries(client, owner):
    from app.models.identity import Organization, User
    from app.services.auth import _issue
    from app.services.seed import bootstrap_tenant, system_role

    account = _hdfc_manual_account(client)
    uploaded = client.post(
        "/api/v1/statement-intelligence/upload",
        data={"account_id": account["id"]},
        files={"file": ("source.csv", CSV)},
    )
    assert uploaded.status_code == 202
    analysis_id = uploaded.json()["id"]
    with session_scope() as db:
        org = Organization(name="Isolated test organisation", slug="isolated-analysis")
        db.add(org)
        db.flush()
        user = User(
            tenant_id=org.id,
            email="isolated@example.com",
            full_name="Isolated User",
            password_hash="unused-test-only",
            role_id=system_role(db, "owner").id,
            email_verified_at=datetime.now(UTC),
        )
        db.add(user)
        db.flush()
        bootstrap_tenant(db, org.id)
        token = _issue(
            db, user, uuid.uuid4(), None, "synthetic tenant isolation test"
        ).access_token
    headers = {"Authorization": f"Bearer {token}"}
    for suffix in ["", "/file", "/reject"]:
        response = (
            client.post(
                f"/api/v1/statement-intelligence/{analysis_id}{suffix}",
                headers=headers,
                json={"reason": "Must not reach another tenant"},
            )
            if suffix == "/reject"
            else client.get(
                f"/api/v1/statement-intelligence/{analysis_id}{suffix}", headers=headers
            )
        )
        assert response.status_code == 404, response.text
    assert (
        client.get("/api/v1/statement-intelligence", headers=headers).json()["total"]
        == 0
    )
    assert (
        client.get(
            "/api/v1/financial-workbench",
            headers=headers,
            params={"account_id": account["id"]},
        ).json()["accounts"]
        == []
    )
    denied = client.post(
        "/api/v1/statement-intelligence/upload",
        headers=headers,
        data={"account_id": account["id"]},
        files={"file": ("source.csv", CSV)},
    )
    assert denied.status_code == 404
