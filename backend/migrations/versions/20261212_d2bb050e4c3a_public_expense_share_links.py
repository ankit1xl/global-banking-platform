"""public_expense_share_links

Shared expense report links no longer require an organisation login, so access
history must record anonymous opens (user_id nullable) and the kind of access.

Revision ID: d2bb050e4c3a
Revises: b1aa949d3b29
Create Date: 2026-12-12 12:10:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'd2bb050e4c3a'
down_revision: Union[str, None] = 'b1aa949d3b29'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.alter_column('expense_share_access', 'user_id', existing_type=sa.UUID(), nullable=True)
    op.add_column('expense_share_access', sa.Column('event', sa.String(length=20), server_default='open', nullable=False))


def downgrade() -> None:
    op.execute("DELETE FROM expense_share_access WHERE user_id IS NULL")
    op.drop_column('expense_share_access', 'event')
    op.alter_column('expense_share_access', 'user_id', existing_type=sa.UUID(), nullable=False)
