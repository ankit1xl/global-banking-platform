import uuid
from datetime import UTC, datetime
from decimal import Decimal
from email.message import EmailMessage

from sqlalchemy import select
from app.database.session import session_scope
from app.models import BankAccount, AccountBalance, AutomationJob
from app.models.schedules import BalanceAlert
from app.models.system import SystemSetting
from app.balances.service import record_snapshot, check_low_balance
from app.services.monitoring import settings_for
from tests.test_automation_first import _hdfc_manual_account


def test_named_alert_levels_are_account_scoped_and_evaluate_real_balances(
    client, owner
):
    account = _hdfc_manual_account(client)
    rules = [
        dict(
            id="a" * 16,
            name="Low balance",
            severity="warning",
            condition="below",
            threshold="1000",
            enabled=True,
        ),
        dict(
            id="b" * 16,
            name="Emergency minimum",
            severity="emergency",
            condition="below",
            threshold="500",
            enabled=True,
        ),
    ]
    response = client.put(
        f"/api/v1/accounts/{account['id']}/monitoring",
        json={
            "email_enabled": True,
            "use_default_recipient": True,
            "custom_rules": rules,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["recipients"]
    with session_scope() as db:
        a = db.get(BankAccount, uuid.UUID(account["id"]))
        for amount in ["800", "400"]:
            record_snapshot(
                db,
                account=a,
                balance_type="available",
                amount=Decimal(amount),
                currency="INR",
                source="provider",
                as_of=datetime.now(UTC),
            )
            check_low_balance(db, a)
        events = list(
            db.scalars(select(BalanceAlert).where(BalanceAlert.account_id == a.id))
        )
        assert {e.alert_type for e in events} == {
            "custom:" + "a" * 16,
            "custom:" + "b" * 16,
        }
        jobs = list(
            db.scalars(
                select(AutomationJob).where(AutomationJob.job_type == "threshold_email")
            )
        )
        assert {j.payload["alert_name"] for j in jobs} == {
            "Low balance",
            "Emergency minimum",
        }
        assert (
            next(
                j for j in jobs if j.payload["alert_name"] == "Emergency minimum"
            ).payload["severity"]
            == "emergency"
        )
        assert settings_for(db, a).custom_rules[0].threshold == Decimal("1000")
    invalid = client.put(
        f"/api/v1/accounts/{account['id']}/monitoring",
        json={"custom_rules": [rules[0], rules[0]]},
    )
    assert invalid.status_code == 422


def test_provider_identifier_merges_relabelled_import_without_losing_original(
    client, owner
):
    from app.transactions.ingest import IncomingTransaction, ingest
    from app.models import Transaction

    a_id = uuid.UUID(_hdfc_manual_account(client)["id"])
    with session_scope() as db:
        a = db.get(BankAccount, a_id)
        common = dict(
            booking_date=datetime.now(UTC).date(),
            debit=Decimal("10"),
            credit=Decimal("0"),
            currency="INR",
            provider_transaction_id="bank-unique-001",
        )
        assert (
            ingest(
                db,
                a,
                [IncomingTransaction(description="Original bank wording", **common)],
                source="provider",
            ).inserted
            == 1
        )
        result = ingest(
            db,
            a,
            [IncomingTransaction(description="Updated provider wording", **common)],
            source="provider",
        )
        assert result.duplicates == 1 and result.inserted == 0
        row = db.scalar(select(Transaction).where(Transaction.account_id == a.id))
        assert (
            row.description == "Original bank wording"
            and row.raw_data == {}
        )
        provenance=db.scalar(select(SystemSetting).where(SystemSetting.key==f"transaction_sources:{row.id}"))
        assert provenance.value['sources'][0]['provider_transaction_id']=='bank-unique-001'
        repeat = {**common, "provider_transaction_id": None}
        assert (
            ingest(
                db,
                a,
                [
                    IncomingTransaction(
                        description="Repeated legitimate payment", **repeat
                    ),
                    IncomingTransaction(
                        description="Repeated legitimate payment", **repeat
                    ),
                ],
                source="provider",
            ).inserted
            == 2
        )


def test_email_embeds_only_verified_screenshot_from_the_same_account_run(client, owner):
    import fitz
    from app.automation.queue import enqueue
    from app.notifications.evidence import attach_run_evidence
    from app.statements.storage import save_generated, sha256_bytes

    a_id = uuid.UUID(_hdfc_manual_account(client)["id"])
    with fitz.open() as doc:
        doc.new_page(width=100, height=100)
        png = doc[0].get_pixmap().tobytes("png")
    logo_response = client.put(
        f"/api/v1/institutions/{client.get(f'/api/v1/accounts/{a_id}').json()['institution']['id']}/logo",
        files={"file": ("logo.png", png, "image/png")},
    )
    assert logo_response.status_code == 200, logo_response.text
    with session_scope() as db:
        a = db.get(BankAccount, a_id)
        run, _ = enqueue(
            db, tenant_id=a.tenant_id, account_id=a.id, job_type="open_bank_login"
        )
        record_snapshot(
            db,
            account=a,
            balance_type="available",
            amount=Decimal("50"),
            currency="INR",
            source="browser",
            as_of=datetime.now(UTC),
            job_id=run.id,
        )
        balance = db.scalar(
            select(AccountBalance).where(AccountBalance.account_id == a.id)
        )
        path = save_generated(
            "bank_evidence", a.tenant_id, f"{run.id}/account.png", png
        )
        row = SystemSetting(
            tenant_id=a.tenant_id,
            key=f"bank_observation:{a.id}",
            value={
                "job_id": str(run.id),
                "image_path": path,
                "image_sha256": sha256_bytes(png),
            },
        )
        db.add(row)
        db.flush()
        mail, _ = enqueue(
            db,
            tenant_id=a.tenant_id,
            account_id=a.id,
            job_type="balance_email",
            parent_job_id=run.id,
            idempotency_key="test-evidence-mail",
        )
        message = EmailMessage()
        message.set_content("Test only")
        message.add_alternative(
            "<html><body><!--bank-logo-->Test only</body></html>", subtype="html"
        )
        from app.notifications.evidence import attach_bank_logo

        assert attach_bank_logo(db, a, message) is True
        assert attach_run_evidence(db, mail, a, balance, message) is True
        assert any(part.get_content_type() == "image/png" for part in message.walk())
        row.value = {**row.value, "job_id": str(uuid.uuid4())}
        db.flush()
        other = EmailMessage()
        other.set_content("Test")
        other.add_alternative("<body>Test</body>", subtype="html")
        assert attach_run_evidence(db, mail, a, balance, other) is False
