"""Platform administrators, tenant lifecycle, plans and subscriptions.

Revision ID: b4c5d6e7f8a9
Revises: a3b4c5d6e7f8
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql as pg

revision = "b4c5d6e7f8a9"
down_revision = "a3b4c5d6e7f8"
branch_labels = depends_on = None


def timestamps():
    return [sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())]


def upgrade():
    op.add_column("users", sa.Column("is_platform_admin", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("organizations", sa.Column("status", sa.String(20), nullable=False, server_default="active"))
    op.add_column("organizations", sa.Column("status_reason", sa.String(500)))
    op.execute("UPDATE organizations SET status='archived' WHERE deleted_at IS NOT NULL")
    op.create_table("saas_plans", sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column("code", sa.String(50), nullable=False, unique=True), sa.Column("name", sa.String(120), nullable=False),
        sa.Column("price", sa.Numeric(12, 2), nullable=False), sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("interval", sa.String(10), nullable=False), sa.Column("bank_limit", sa.Integer()),
        sa.Column("user_limit", sa.Integer()), sa.Column("storage_mb_limit", sa.Integer()),
        sa.Column("is_active", sa.Boolean(), nullable=False), *timestamps())
    op.create_table("tenant_subscriptions", sa.Column("id", pg.UUID(as_uuid=True), primary_key=True),
        sa.Column("tenant_id", pg.UUID(as_uuid=True), sa.ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("plan_id", pg.UUID(as_uuid=True), sa.ForeignKey("saas_plans.id"), nullable=False),
        sa.Column("status", sa.String(20), nullable=False), sa.Column("expires_at", sa.DateTime(timezone=True)), *timestamps())
    op.create_index("ix_tenant_subscriptions_tenant_id", "tenant_subscriptions", ["tenant_id"])
    op.create_table("platform_settings", sa.Column("key", sa.String(80), primary_key=True),
        sa.Column("value", pg.JSONB(), nullable=False), *timestamps())
    op.execute("""INSERT INTO saas_plans (id,code,name,price,currency,interval,is_active)
        VALUES ('00000000-0000-4000-8000-000000000001','free','Free',0,'INR','monthly',true)""")
    op.execute("""INSERT INTO tenant_subscriptions (id,tenant_id,plan_id,status)
        SELECT gen_random_uuid(),id,'00000000-0000-4000-8000-000000000001','active' FROM organizations""")


def downgrade():
    op.drop_table("platform_settings")
    op.drop_table("tenant_subscriptions")
    op.drop_table("saas_plans")
    op.drop_column("organizations", "status_reason")
    op.drop_column("organizations", "status")
    op.drop_column("users", "is_platform_admin")
