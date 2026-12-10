"""Named account and report schedules."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision = "e1f2a3b4c5d6"
down_revision = "d9e0f1a2b3c4"
branch_labels = depends_on = None


def upgrade():
    # Preserve permitted identifiers while permanently removing legacy saved bank passwords.
    from app.core.crypto import decrypt_json, encrypt_json
    connection = op.get_bind()
    for account in connection.execute(sa.text("SELECT id, tenant_id, browser_identifier_encrypted FROM bank_accounts WHERE browser_identifier_encrypted IS NOT NULL")).mappings():
        credentials = decrypt_json(account["browser_identifier_encrypted"], str(account["tenant_id"]))
        if "password" in credentials:
            credentials.pop("password")
            connection.execute(sa.text("UPDATE bank_accounts SET browser_identifier_encrypted=:value WHERE id=:id"),
                {"id": account["id"], "value": encrypt_json(credentials, str(account["tenant_id"]))})
    op.create_table("schedules",
        sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", pg.UUID(as_uuid=True), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("paused", sa.Boolean(), nullable=False),
        sa.Column("configuration", pg.JSONB(), nullable=False),
        sa.Column("next_run_at", sa.DateTime(timezone=True)),
        sa.Column("last_run_at", sa.DateTime(timezone=True)),
        sa.Column("created_by", pg.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("kind IN ('automation','report')", name="ck_schedule_kind"))
    op.create_index("ix_schedules_tenant_id", "schedules", ["tenant_id"])
    op.create_index("ix_schedules_next_run_at", "schedules", ["next_run_at"])
    op.create_table("schedule_accounts",
        sa.Column("schedule_id", pg.UUID(as_uuid=True), sa.ForeignKey("schedules.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("account_id", pg.UUID(as_uuid=True), sa.ForeignKey("bank_accounts.id"), primary_key=True))
    op.create_table("balance_alerts",
        sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", pg.UUID(as_uuid=True), sa.ForeignKey("organizations.id"), nullable=False),
        sa.Column("account_id", pg.UUID(as_uuid=True), sa.ForeignKey("bank_accounts.id"), nullable=False),
        sa.Column("balance_id", pg.UUID(as_uuid=True), sa.ForeignKey("account_balances.id")),
        sa.Column("alert_type", sa.String(30), nullable=False),
        sa.Column("threshold", sa.Numeric(20, 4)), sa.Column("amount", sa.Numeric(20, 4)),
        sa.Column("dedupe_key", sa.String(200), nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.Column("email_job_id", pg.UUID(as_uuid=True), sa.ForeignKey("automation_jobs.id")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("tenant_id", "dedupe_key"))
    op.create_index("ix_balance_alerts_tenant_id", "balance_alerts", ["tenant_id"])
    op.create_index("ix_balance_alerts_account_id", "balance_alerts", ["account_id"])


def downgrade():
    op.drop_table("balance_alerts")
    op.drop_table("schedule_accounts")
    op.drop_table("schedules")
