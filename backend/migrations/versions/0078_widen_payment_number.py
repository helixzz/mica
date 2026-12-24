"""Widen payment_records.payment_number from VARCHAR(32) to VARCHAR(64).

Revision ID: 0078
Revises: 0077
Create Date: 2026-12-24

Long contract numbers (up to 64 chars) caused ``PAY-{contract_number}-001``
to exceed 32 characters and raise StringDataRightTruncationError *after*
creating a Feishu approval instance, leaving orphan approvals and triggering
duplicate submissions on retry.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0078"
down_revision = "0077"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "payment_records",
        "payment_number",
        existing_type=sa.String(length=32),
        type_=sa.String(length=64),
        existing_nullable=False,
    )


def downgrade() -> None:
    op.alter_column(
        "payment_records",
        "payment_number",
        existing_type=sa.String(length=64),
        type_=sa.String(length=32),
        existing_nullable=False,
    )
