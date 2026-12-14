"""Add close_reason, closed_by_id, and closed_at to purchase_orders."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0075"
down_revision = "0074"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("purchase_orders", sa.Column("close_reason", sa.Text(), nullable=True))
    op.add_column(
        "purchase_orders",
        sa.Column("closed_by_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_purchase_orders_closed_by_id_users",
        "purchase_orders",
        "users",
        ["closed_by_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_purchase_orders_closed_by_id_users", "purchase_orders", type_="foreignkey"
    )
    op.drop_column("purchase_orders", "closed_at")
    op.drop_column("purchase_orders", "closed_by_id")
    op.drop_column("purchase_orders", "close_reason")
