"""recurring service spend: PO-free contracts, PaymentSchedule three-amount decoupling & bill_number, nullable PaymentRecord.po_id, Invoice.contract_id

Revision ID: 0073
Revises: 0072
Create Date: 2026-12-09
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0073"
down_revision = "0072"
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
        "key": "recurring.default_mom_increase_pct",
        "category": "approval",
        "value": "to_jsonb(20)",
        "data_type": "int",
        "default_value": "to_jsonb(20)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(1000)",
        "description_zh": "周期服务账单较上期环比涨幅默认例外审批阈值（%）",
        "description_en": "Default MoM percentage increase threshold for recurring bill exception approval",
    },
    {
        "key": "recurring.default_mom_min_abs_cny",
        "category": "approval",
        "value": "to_jsonb(2000)",
        "data_type": "int",
        "default_value": "to_jsonb(2000)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(1000000)",
        "description_zh": "周期服务账单环比涨幅触发例外审批的最低绝对差额门槛（人民币）",
        "description_en": "Minimum absolute CNY increase threshold for recurring bill MoM exception approval",
    },
    {
        "key": "recurring.check_cumulative_total",
        "category": "approval",
        "value": "to_jsonb(false)",
        "data_type": "bool",
        "default_value": "to_jsonb(false)",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "是否开启周期服务合同累计金额超合同总额的例外审批检查",
        "description_en": "Check whether cumulative recurring bills exceed capped contract total",
    },
    {
        "key": "recurring.auto_confirm_days_before_due",
        "category": "contract",
        "value": "to_jsonb(3)",
        "data_type": "int",
        "default_value": "to_jsonb(3)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(30)",
        "description_zh": "开启自动确认的固定月租合同在到期前多少天自动确认并进入待付池",
        "description_en": "Days before due date to auto-confirm fixed recurring bills when enabled",
    },
    {
        "key": "recurring.bill_reminder_days_before_due",
        "category": "contract",
        "value": "to_jsonb(5)",
        "data_type": "int",
        "default_value": "to_jsonb(5)",
        "min_value": "to_jsonb(1)",
        "max_value": "to_jsonb(30)",
        "description_zh": "周期服务账单到期前多少天向责任人发送核账提醒",
        "description_en": "Days before due date to remind contract owners to confirm monthly bills",
    },
]


def upgrade() -> None:
    # 1. Contracts: allow PO-free recurring service contracts & add recurring metadata
    op.alter_column("contracts", "po_id", existing_type=postgresql.UUID(as_uuid=True), nullable=True)

    op.add_column(
        "contracts",
        sa.Column(
            "contract_type",
            sa.String(32),
            nullable=False,
            server_default=sa.text("'po_linked'"),
        ),
    )
    op.add_column("contracts", sa.Column("service_category", sa.String(32), nullable=True))
    op.add_column("contracts", sa.Column("billing_mode", sa.String(16), nullable=True))
    op.add_column("contracts", sa.Column("billing_cycle", sa.String(16), nullable=True))
    op.add_column("contracts", sa.Column("billing_day", sa.Integer(), nullable=True))
    op.add_column(
        "contracts", sa.Column("estimated_period_amount", sa.Numeric(18, 4), nullable=True)
    )
    op.add_column("contracts", sa.Column("monthly_budget_cap", sa.Numeric(18, 4), nullable=True))
    op.add_column(
        "contracts", sa.Column("mom_increase_pct_threshold", sa.Numeric(8, 2), nullable=True)
    )
    op.add_column(
        "contracts", sa.Column("mom_increase_min_abs_cny", sa.Numeric(18, 4), nullable=True)
    )
    op.add_column(
        "contracts",
        sa.Column(
            "exception_approval_mode",
            sa.String(24),
            nullable=False,
            server_default=sa.text("'auto_threshold'"),
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "auto_confirm_fixed",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "is_uncapped",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "cost_center_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("cost_centers.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "department_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("departments.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "expense_type_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("lookup_values.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "procurement_category_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("procurement_categories.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "owner_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "parent_contract_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("contracts.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "contracts",
        sa.Column(
            "renewal_reminder_days",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("60"),
        ),
    )

    op.create_index("ix_contracts_contract_type", "contracts", ["contract_type"])
    op.create_index("ix_contracts_cost_center_id", "contracts", ["cost_center_id"])
    op.create_index("ix_contracts_department_id", "contracts", ["department_id"])
    op.create_index("ix_contracts_owner_id", "contracts", ["owner_id"])
    op.create_index("ix_contracts_parent_contract_id", "contracts", ["parent_contract_id"])

    op.execute(
        sa.text(
            """
            ALTER TABLE contracts ADD CONSTRAINT ck_contracts_type_requirements CHECK (
                (contract_type = 'po_linked' AND po_id IS NOT NULL)
                OR (
                    contract_type = 'recurring_service'
                    AND company_id IS NOT NULL
                    AND department_id IS NOT NULL
                    AND cost_center_id IS NOT NULL
                    AND owner_id IS NOT NULL
                    AND service_category IS NOT NULL
                    AND billing_mode IS NOT NULL
                    AND billing_cycle IS NOT NULL
                )
            )
            """
        )
    )

    # 2. PaymentSchedule: three-amount decoupling, bill_number, billing_period & exception tracking
    op.add_column("payment_schedules", sa.Column("billing_period", sa.String(16), nullable=True))
    op.add_column("payment_schedules", sa.Column("bill_number", sa.String(64), nullable=True))
    op.add_column(
        "payment_schedules", sa.Column("confirmed_amount", sa.Numeric(18, 4), nullable=True)
    )
    op.add_column(
        "payment_schedules",
        sa.Column("service_confirmed_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "payment_schedules",
        sa.Column(
            "service_confirmed_by_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("payment_schedules", sa.Column("service_confirm_note", sa.Text(), nullable=True))
    op.add_column(
        "payment_schedules",
        sa.Column(
            "bill_document_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("documents.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "payment_schedules",
        sa.Column(
            "exception_status",
            sa.String(24),
            nullable=False,
            server_default=sa.text("'none'"),
        ),
    )
    op.add_column(
        "payment_schedules",
        sa.Column("exception_reasons_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "payment_schedules",
        sa.Column(
            "active_approval_instance_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("approval_instances.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column(
        "payment_schedules",
        sa.Column(
            "confirmation_version",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )

    op.create_index("ix_payment_schedules_billing_period", "payment_schedules", ["billing_period"])
    op.create_index(
        "uq_payment_schedules_bill_number",
        "payment_schedules",
        ["bill_number"],
        unique=True,
        postgresql_where=sa.text("bill_number IS NOT NULL"),
    )
    op.create_index(
        "uq_schedule_contract_billing_period",
        "payment_schedules",
        ["contract_id", "billing_period"],
        unique=True,
        postgresql_where=sa.text("contract_id IS NOT NULL AND billing_period IS NOT NULL"),
    )

    # 3. PaymentRecord: nullable po_id with CHECK (po_id IS NOT NULL OR contract_id IS NOT NULL)
    op.alter_column(
        "payment_records", "po_id", existing_type=postgresql.UUID(as_uuid=True), nullable=True
    )
    op.execute(
        sa.text(
            """
            ALTER TABLE payment_records ADD CONSTRAINT ck_payment_records_parent_present
            CHECK (po_id IS NOT NULL OR contract_id IS NOT NULL)
            """
        )
    )

    # 4. Invoice: optional contract_id for PO-free recurring service invoices
    op.add_column(
        "invoices",
        sa.Column(
            "contract_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("contracts.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_index("ix_invoices_contract_id", "invoices", ["contract_id"])

    # 5. Seed system_parameters
    for param in _PARAMETERS:
        op.execute(sa.text(_PARAMETER_TEMPLATE.format(**param)))


def downgrade() -> None:
    keys = ", ".join(f"'{p['key']}'" for p in _PARAMETERS)
    op.execute(sa.text(f"DELETE FROM system_parameters WHERE key IN ({keys})"))

    op.drop_index("ix_invoices_contract_id", table_name="invoices")
    op.drop_column("invoices", "contract_id")

    op.execute(
        sa.text(
            "ALTER TABLE payment_records DROP CONSTRAINT IF EXISTS ck_payment_records_parent_present"
        )
    )
    op.alter_column(
        "payment_records", "po_id", existing_type=postgresql.UUID(as_uuid=True), nullable=False
    )

    op.drop_index("uq_schedule_contract_billing_period", table_name="payment_schedules")
    op.drop_index("uq_payment_schedules_bill_number", table_name="payment_schedules")
    op.drop_index("ix_payment_schedules_billing_period", table_name="payment_schedules")
    for col in (
        "confirmation_version",
        "active_approval_instance_id",
        "exception_reasons_json",
        "exception_status",
        "bill_document_id",
        "service_confirm_note",
        "service_confirmed_by_id",
        "service_confirmed_at",
        "confirmed_amount",
        "bill_number",
        "billing_period",
    ):
        op.drop_column("payment_schedules", col)

    op.execute(
        sa.text("ALTER TABLE contracts DROP CONSTRAINT IF EXISTS ck_contracts_type_requirements")
    )
    for idx in (
        "ix_contracts_parent_contract_id",
        "ix_contracts_owner_id",
        "ix_contracts_department_id",
        "ix_contracts_cost_center_id",
        "ix_contracts_contract_type",
    ):
        op.drop_index(idx, table_name="contracts")
    for col in (
        "renewal_reminder_days",
        "parent_contract_id",
        "owner_id",
        "procurement_category_id",
        "expense_type_id",
        "department_id",
        "cost_center_id",
        "is_uncapped",
        "auto_confirm_fixed",
        "exception_approval_mode",
        "mom_increase_min_abs_cny",
        "mom_increase_pct_threshold",
        "monthly_budget_cap",
        "estimated_period_amount",
        "billing_day",
        "billing_cycle",
        "billing_mode",
        "service_category",
        "contract_type",
    ):
        op.drop_column("contracts", col)
    op.alter_column(
        "contracts", "po_id", existing_type=postgresql.UUID(as_uuid=True), nullable=False
    )
