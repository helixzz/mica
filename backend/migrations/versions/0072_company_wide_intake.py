"""company-wide intake: role separation, public catalog, address scope, PR triage fields, and params

Revision ID: 0072
Revises: 0071
Create Date: 2026-12-09
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0072"
down_revision = "0071"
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
ON CONFLICT (key) DO NOTHING
"""

_PARAMETERS: list[dict[str, str]] = [
    {
        "key": "pr.fast_track_max_amount_cny",
        "category": "approval",
        "value": "to_jsonb(5000)",
        "data_type": "int",
        "default_value": "to_jsonb(5000)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(1000000)",
        "description_zh": "普通员工公开标准目录直通跳过采购初审的最大金额阈值（人民币，0 表示关闭直通）",
        "description_en": "Maximum CNY total for employee public-catalog fast-track skipping procurement triage (0 disables)",
    },
    {
        "key": "pr.price_calibration_notify_pct",
        "category": "approval",
        "value": "to_jsonb(30)",
        "data_type": "int",
        "default_value": "to_jsonb(30)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(1000)",
        "description_zh": "采购初审核价较员工估算上浮触发强提醒与必填说明的比例阈值（%）",
        "description_en": "Percentage increase threshold over employee estimate requiring procurement calibration note & alert",
    },
    {
        "key": "pr.price_calibration_min_abs_cny",
        "category": "approval",
        "value": "to_jsonb(2000)",
        "data_type": "int",
        "default_value": "to_jsonb(2000)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(1000000)",
        "description_zh": "采购初审核价上浮触发强提醒的最低绝对差额阈值（人民币）",
        "description_en": "Minimum absolute CNY increase threshold for procurement price calibration alert",
    },
    {
        "key": "pr.triage_sla_hours",
        "category": "approval",
        "value": "to_jsonb(24)",
        "data_type": "int",
        "default_value": "to_jsonb(24)",
        "min_value": "to_jsonb(1)",
        "max_value": "to_jsonb(720)",
        "description_zh": "IT 预审与采购初审待处理超期提醒阈值（小时）",
        "description_en": "SLA reminder threshold in hours for pending IT and procurement triage queues",
    },
    {
        "key": "api.allow_requester_pat",
        "category": "api",
        "value": "to_jsonb(false)",
        "data_type": "bool",
        "default_value": "to_jsonb(false)",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "是否允许普通员工（requester）创建个人访问令牌（PAT）",
        "description_en": "Whether ordinary employees (requester) may create Personal Access Tokens",
    },
    {
        "key": "auth.saml.preserve_manual_roles",
        "category": "auth",
        "value": "to_jsonb(true)",
        "data_type": "bool",
        "default_value": "to_jsonb(true)",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "SAML 组映射登录时保留本地手工配置的非普通员工角色，避免被覆盖",
        "description_en": "Preserve locally assigned non-requester roles during SAML group mapping login",
    },
]


def upgrade() -> None:
    # 1. Expand users role CheckConstraint to include it_specialist
    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_ck_users_valid_role"))
    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_valid_role"))
    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS valid_role"))
    op.execute(
        sa.text(
            "ALTER TABLE users ADD CONSTRAINT ck_users_ck_users_valid_role "
            "CHECK (role IN ('admin','requester','it_specialist','it_buyer',"
            "'dept_manager','finance_auditor','procurement_mgr'))"
        )
    )

    # 2. Item public catalog & fast-track fields
    op.add_column(
        "items",
        sa.Column(
            "catalog_visibility",
            sa.String(16),
            nullable=False,
            server_default=sa.text("'internal'"),
        ),
    )
    op.add_column(
        "items",
        sa.Column("catalog_guide_price", sa.Numeric(18, 4), nullable=True),
    )
    op.add_column(
        "items",
        sa.Column(
            "skip_it_review",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column(
        "items",
        sa.Column(
            "default_expense_type_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("lookup_values.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "items",
        sa.Column(
            "allow_auto_procurement_pass",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.create_index("ix_items_catalog_visibility", "items", ["catalog_visibility"])

    # 3. DeliveryAddress shared_scope (fail-closed 'restricted' by default) + backfill NULL company_id
    op.add_column(
        "delivery_addresses",
        sa.Column(
            "shared_scope",
            sa.String(16),
            nullable=False,
            server_default=sa.text("'restricted'"),
        ),
    )
    op.execute(
        sa.text(
            """
            UPDATE delivery_addresses
            SET company_id = (SELECT id FROM companies ORDER BY created_at ASC LIMIT 1)
            WHERE owner_id IS NULL
              AND company_id IS NULL
              AND EXISTS (SELECT 1 FROM companies)
            """
        )
    )

    # 4. PurchaseRequisition intake / triage fields
    op.add_column(
        "purchase_requisitions",
        sa.Column(
            "request_category",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'general'"),
        ),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column(
            "intake_track",
            sa.String(16),
            nullable=False,
            server_default=sa.text("'standard'"),
        ),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("requester_estimated_total", sa.Numeric(18, 4), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("returned_from_stage", sa.String(32), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("it_review_items_fingerprint", sa.String(64), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column(
            "triage_assignee_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("triage_entered_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column(
            "it_reviewed_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("it_reviewed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("it_review_comment", sa.Text(), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column(
            "procurement_reviewed_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("procurement_reviewed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("procurement_review_comment", sa.Text(), nullable=True),
    )
    op.add_column(
        "purchase_requisitions",
        sa.Column("internal_fulfillment_note", sa.Text(), nullable=True),
    )
    op.create_index(
        "ix_pr_status_triage_entered_at",
        "purchase_requisitions",
        ["status", "triage_entered_at"],
    )
    op.create_index(
        "ix_pr_it_reviewed_by_id",
        "purchase_requisitions",
        ["it_reviewed_by_id"],
    )
    op.create_index(
        "ix_pr_triage_assignee_id",
        "purchase_requisitions",
        ["triage_assignee_id"],
    )

    # 5. PRItem line-level internal stock fulfillment
    op.add_column(
        "pr_items",
        sa.Column(
            "fulfilled_internally",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column(
        "pr_items",
        sa.Column("internal_fulfillment_note", sa.Text(), nullable=True),
    )

    # 6. Seed system_parameters
    for param in _PARAMETERS:
        op.execute(sa.text(_PARAMETER_TEMPLATE.format(**param)))


def downgrade() -> None:
    keys = ", ".join(f"'{p['key']}'" for p in _PARAMETERS)
    op.execute(sa.text(f"DELETE FROM system_parameters WHERE key IN ({keys})"))

    op.drop_column("pr_items", "internal_fulfillment_note")
    op.drop_column("pr_items", "fulfilled_internally")

    op.drop_index("ix_pr_triage_assignee_id", table_name="purchase_requisitions")
    op.drop_index("ix_pr_it_reviewed_by_id", table_name="purchase_requisitions")
    op.drop_index("ix_pr_status_triage_entered_at", table_name="purchase_requisitions")
    for col in (
        "internal_fulfillment_note",
        "procurement_review_comment",
        "procurement_reviewed_at",
        "procurement_reviewed_by_id",
        "it_review_comment",
        "it_reviewed_at",
        "it_reviewed_by_id",
        "triage_entered_at",
        "triage_assignee_id",
        "it_review_items_fingerprint",
        "returned_from_stage",
        "requester_estimated_total",
        "intake_track",
        "request_category",
    ):
        op.drop_column("purchase_requisitions", col)

    op.drop_column("delivery_addresses", "shared_scope")

    op.drop_index("ix_items_catalog_visibility", table_name="items")
    for col in (
        "allow_auto_procurement_pass",
        "default_expense_type_id",
        "skip_it_review",
        "catalog_guide_price",
        "catalog_visibility",
    ):
        op.drop_column("items", col)

    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_ck_users_valid_role"))
    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS ck_users_valid_role"))
    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS valid_role"))
    op.execute(
        sa.text(
            "ALTER TABLE users ADD CONSTRAINT ck_users_ck_users_valid_role "
            "CHECK (role IN ('admin','requester','it_buyer',"
            "'dept_manager','finance_auditor','procurement_mgr'))"
        )
    )
