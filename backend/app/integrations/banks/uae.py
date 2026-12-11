"""Requested UAE directory metadata. Inclusion makes no automated access claim."""
UAE_BANKS = (
    ("adcb", "Abu Dhabi Commercial Bank (ADCB)"),
    ("adib", "Abu Dhabi Islamic Bank (ADIB)"),
    ("al-hilal", "Al Hilal Bank"),
    ("bob", "Bank of Baroda (BOB)"),
    ("citibank", "Citibank N.A."),
    ("cbd", "Commercial Bank of Dubai (CBD)"),
    ("dib", "Dubai Islamic Bank (DIB)"),
    ("emirates-islamic", "Emirates Islamic"),
    ("enbd", "Emirates NBD (ENBD)"),
    ("hsbc", "HSBC UAE"),
    ("mashreq", "Mashreq Bank"),
    ("rakbank", "RAKBANK"),
    ("standard-chartered", "Standard Chartered"),
    ("wio", "Wio Bank PJSC"),
)


def seed(db):
    import uuid
    from sqlalchemy.dialects.postgresql import insert
    from sqlalchemy import select, text
    from app.models import BankProvider, Institution
    # The existing nullable-tenant unique key cannot prevent global NULL duplicates.
    db.execute(text("SELECT pg_advisory_xact_lock(1748123914)"))
    provider = db.scalar(select(BankProvider).where(BankProvider.code == "manual_upload"))
    for code, name in UAE_BANKS:
        key = f"directory:AE:{code}"
        if not db.scalar(select(Institution.id).where(Institution.tenant_id.is_(None), Institution.external_id == key)):
            db.execute(insert(Institution).values(id=uuid.uuid4(), tenant_id=None, provider_id=provider.id,
                country_code="AE", name=name, external_id=key, supported_currencies=[], supports_balances=False,
                supports_transactions=False, supports_statements=True, is_demo=False))
