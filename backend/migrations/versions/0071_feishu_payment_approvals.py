"""feishu payment approvals: track native Feishu payment workflow instances and detail rows

Revision ID: 0071
Revises: 0070
Create Date: 2026-12-03

Connects Mica payment schedules and payment records to the enterprise Feishu
native payment approval workflow (single-row and multi-row consolidated
submissions, node-level payment confirmation on bank-receipt upload, and
reverse-linking of existing Feishu instances).
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0071"
down_revision = "0070"
branch_labels = None
depends_on = None

_PARAMETER_TEMPLATE = """
INSERT INTO system_parameters (
    id, key, category, value, data_type, default_value, min_value, max_value,
    unit, description_zh, description_en, is_sensitive, updated_by_id,
    created_at, updated_at
) VALUES (
    gen_random_uuid(), '{key}', '{category}',
    {value}, '{data_type}', {default_value}, {min_value}, {max_value}, NULL,
    '{description_zh}', '{description_en}', false, NULL, now(), now()
)
"""

_PARAMETERS: list[dict[str, str]] = [
    {
        "key": "feishu.payment_sync_interval_minutes",
        "category": "feishu",
        "value": "to_jsonb(5)",
        "data_type": "int",
        "default_value": "to_jsonb(5)",
        "min_value": "to_jsonb(1)",
        "max_value": "to_jsonb(60)",
        "description_zh": "飞书付款审批状态轮询兜底间隔（分钟）",
        "description_en": "Fallback polling interval in minutes for syncing Feishu payment approvals",
    },
    {
        "key": "feishu.payment_approver_labels",
        "category": "feishu",
        "value": "'{}'::jsonb",
        "data_type": "json",
        "default_value": "'{}'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "飞书付款审批候选人 open_id 到显示名称的兜底映射（JSON 对象）",
        "description_en": "Fallback JSON map from Feishu approver open_id to display name",
    },
    {
        "key": "feishu.payment_default_mgmt_approvers",
        "category": "feishu",
        "value": "'[]'::jsonb",
        "data_type": "json",
        "default_value": "'[]'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "飞书付款审批默认管理审批人 open_id 列表（JSON 数组）",
        "description_en": "Default management approver open_id list for Feishu payment approvals",
    },
]


def upgrade() -> None:
    op.create_table(
        "feishu_payment_approvals",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("instance_code", sa.String(64), nullable=False, unique=True),
        sa.Column("serial_number", sa.String(64), nullable=True),
        sa.Column("approval_code", sa.String(64), nullable=False),
        sa.Column("idempotency_uuid", sa.String(64), nullable=True, unique=True),
        sa.Column(
            "initiator_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("initiator_feishu_user_id", sa.String(64), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("payment_deadline", sa.Date(), nullable=True),
        sa.Column(
            "feishu_status",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'PENDING'"),
        ),
        sa.Column(
            "business_stage",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'in_review'"),
        ),
        sa.Column("current_node_name", sa.String(128), nullable=True),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("source", sa.String(16), nullable=False, server_default=sa.text("'mica'")),
        sa.Column(
            "approvers_json",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "receipt_document_ids",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "supplement_invoice_document_ids",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "timeline_snapshot",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("last_synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sync_error", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_feishu_payment_approvals_instance_code",
        "feishu_payment_approvals",
        ["instance_code"],
    )
    op.create_index(
        "ix_feishu_payment_approvals_serial_number",
        "feishu_payment_approvals",
        ["serial_number"],
    )
    op.create_index(
        "ix_feishu_payment_approvals_initiator_id",
        "feishu_payment_approvals",
        ["initiator_id"],
    )
    op.create_index(
        "ix_feishu_payment_approvals_business_stage",
        "feishu_payment_approvals",
        ["business_stage"],
    )

    op.create_table(
        "feishu_payment_approval_items",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "approval_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("feishu_payment_approvals.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("row_index", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column(
            "payment_schedule_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("payment_schedules.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "payment_record_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("payment_records.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "contract_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("contracts.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "po_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("purchase_orders.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "invoice_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("invoices.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("project_name", sa.String(255), nullable=True),
        sa.Column("amount", sa.Numeric(18, 4), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False, server_default=sa.text("'CNY'")),
        sa.Column("is_foreign", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "fee_attribution",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'non_rd'"),
        ),
        sa.Column("contract_entity", sa.String(128), nullable=True),
        sa.Column("has_invoice", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index(
        "ix_feishu_payment_approval_items_approval_id",
        "feishu_payment_approval_items",
        ["approval_id"],
    )
    op.create_index(
        "ix_feishu_payment_approval_items_schedule_id",
        "feishu_payment_approval_items",
        ["payment_schedule_id"],
    )
    op.create_index(
        "ix_feishu_payment_approval_items_payment_id",
        "feishu_payment_approval_items",
        ["payment_record_id"],
    )
    op.create_index(
        "ix_feishu_payment_approval_items_contract_id",
        "feishu_payment_approval_items",
        ["contract_id"],
    )
    op.create_index(
        "ix_feishu_payment_approval_items_po_id",
        "feishu_payment_approval_items",
        ["po_id"],
    )

    for param in _PARAMETERS:
        op.execute(sa.text(_PARAMETER_TEMPLATE.format(**param)))


def downgrade() -> None:
    for param in _PARAMETERS:
        op.execute(
            sa.text("DELETE FROM system_parameters WHERE key = :key").bindparams(key=param["key"])
        )

    op.drop_index(
        "ix_feishu_payment_approval_items_po_id", table_name="feishu_payment_approval_items"
    )
    op.drop_index(
        "ix_feishu_payment_approval_items_contract_id", table_name="feishu_payment_approval_items"
    )
    op.drop_index(
        "ix_feishu_payment_approval_items_payment_id", table_name="feishu_payment_approval_items"
    )
    op.drop_index(
        "ix_feishu_payment_approval_items_schedule_id", table_name="feishu_payment_approval_items"
    )
    op.drop_index(
        "ix_feishu_payment_approval_items_approval_id", table_name="feishu_payment_approval_items"
    )
    op.drop_table("feishu_payment_approval_items")

    op.drop_index(
        "ix_feishu_payment_approvals_business_stage", table_name="feishu_payment_approvals"
    )
    op.drop_index("ix_feishu_payment_approvals_initiator_id", table_name="feishu_payment_approvals")
    op.drop_index(
        "ix_feishu_payment_approvals_serial_number", table_name="feishu_payment_approvals"
    )
    op.drop_index(
        "ix_feishu_payment_approvals_instance_code", table_name="feishu_payment_approvals"
    )
    op.drop_table("feishu_payment_approvals")
