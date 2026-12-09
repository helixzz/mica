"""Add Contract.collaborator_ids JSONB for recurring service backup confirmers & strict RBAC."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0074"
down_revision = "0073"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "contracts",
        sa.Column("collaborator_ids", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.create_index(
        "ix_contracts_collaborator_ids",
        "contracts",
        ["collaborator_ids"],
        postgresql_using="gin",
    )


def downgrade() -> None:
    op.drop_index("ix_contracts_collaborator_ids", table_name="contracts")
    op.drop_column("contracts", "collaborator_ids")
