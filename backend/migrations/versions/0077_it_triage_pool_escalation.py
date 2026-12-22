"""Configure L1/L2 IT triage reviewer pool and L1 reminder hours in system_parameters."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0077"
down_revision = "0076"
branch_labels = None
depends_on = None

_PARAMETERS: list[dict[str, str]] = [
    {
        "key": "pr.it_triage_l1_user_ids",
        "category": "approval",
        "value": "'\"[]\"'::jsonb",
        "data_type": "string",
        "default_value": "'\"[]\"'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "unit": "NULL",
        "description_zh": "IT 预审一级（Helpdesk）处理人 user_id 列表（JSON 数组）；为空时回退至默认 IT 预审角色池",
        "description_en": "JSON array of L1 IT Helpdesk triage reviewer user_ids; empty falls back to default IT triage role",
    },
    {
        "key": "pr.it_triage_l2_user_ids",
        "category": "approval",
        "value": "'\"[]\"'::jsonb",
        "data_type": "string",
        "default_value": "'\"[]\"'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "unit": "NULL",
        "description_zh": "IT 预审二级（兜底主管）处理人 user_id 列表（JSON 数组）；超期后升级提醒",
        "description_en": "JSON array of L2 IT triage escalation/fallback supervisor user_ids",
    },
    {
        "key": "pr.it_triage_l1_remind_hours",
        "category": "approval",
        "value": "to_jsonb(4)",
        "data_type": "int",
        "default_value": "to_jsonb(4)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(168)",
        "unit": "'hours'",
        "description_zh": "IT 预审一级（L1）未处理时的催办阈值（小时，0=不发 L1 催办）",
        "description_en": "Hours before sending L1 IT triage reminder (0 disables L1 reminder)",
    },
]

_INSERT_SQL = """
INSERT INTO system_parameters (
    id, key, category, value, data_type, default_value, min_value, max_value,
    unit, description_zh, description_en, is_sensitive, updated_by_id,
    created_at, updated_at
) VALUES (
    gen_random_uuid(), '{key}', '{category}',
    {value}, '{data_type}', {default_value}, {min_value}, {max_value}, {unit},
    '{description_zh}', '{description_en}', false, NULL, now(), now()
)
ON CONFLICT (key) DO NOTHING
"""


def upgrade() -> None:
    for p in _PARAMETERS:
        op.execute(sa.text(_INSERT_SQL.format(**p)))


def downgrade() -> None:
    keys = ", ".join(f"'{p['key']}'" for p in _PARAMETERS)
    op.execute(sa.text(f"DELETE FROM system_parameters WHERE key IN ({keys})"))
