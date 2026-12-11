"""Durable statement analysis, explicit provider consent and review decisions."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision = "c5d6e7f8a9b0"
down_revision = "b4c5d6e7f8a9"
branch_labels = depends_on = None


def upgrade():
    op.create_table("statement_analyses", sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", pg.UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False),
        sa.Column("account_id", pg.UUID(as_uuid=True), sa.ForeignKey("bank_accounts.id"), nullable=False),
        sa.Column("file_id", pg.UUID(as_uuid=True), sa.ForeignKey("statement_files.id"), nullable=False),
        sa.Column("job_id", pg.UUID(as_uuid=True), sa.ForeignKey("automation_jobs.id")),
        sa.Column("statement_id", pg.UUID(as_uuid=True), sa.ForeignKey("statements.id")),
        sa.Column("status", sa.String(30), nullable=False), sa.Column("result", pg.JSONB(), nullable=False),
        sa.Column("error", sa.Text()), sa.Column("requested_by", pg.UUID(as_uuid=True), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("reviewed_by", pg.UUID(as_uuid=True), sa.ForeignKey("users.id")),
        sa.Column("external_consent", pg.JSONB(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))
    op.create_index("ix_statement_analyses_tenant_id", "statement_analyses", ["tenant_id"])
    op.create_index("ix_statement_analyses_account_id", "statement_analyses", ["account_id"])


def downgrade():
    op.drop_table("statement_analyses")
