"""Align schedule tenant foreign keys with TenantScoped deletion policy."""
from alembic import op

revision = "f2a3b4c5d6e7"
down_revision = "e1f2a3b4c5d6"
branch_labels = depends_on = None


def upgrade():
    for table in ("schedules", "balance_alerts"):
        name = f"fk_{table}_tenant_id_organizations"
        op.drop_constraint(name, table, type_="foreignkey")
        op.create_foreign_key(name, table, "organizations", ["tenant_id"], ["id"], ondelete="CASCADE")


def downgrade():
    for table in ("schedules", "balance_alerts"):
        name = f"fk_{table}_tenant_id_organizations"
        op.drop_constraint(name, table, type_="foreignkey")
        op.create_foreign_key(name, table, "organizations", ["tenant_id"], ["id"])
