"""feishu pam gateway: idempotency ledger and system_parameters

Revision ID: 0076
Revises: 0075
Create Date: 2026-12-18

Supports migrating Feishu approval APIs & event webhooks from the direct
self-built Feishu app to the IT-managed Feishu PAM Gateway while keeping
IM card notifications, interactive card callbacks, and contact lookups
on the direct app.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0076"
down_revision = "0075"
branch_labels = None
depends_on = None

_PARAMETERS: list[dict[str, str]] = [
    {
        "key": "feishu.approval_provider",
        "category": "feishu",
        "value": "'\"direct\"'::jsonb",
        "data_type": "string",
        "default_value": "'\"direct\"'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "飞书审批流对接通道（direct=原飞书自建应用，pam_gateway=IT Feishu PAM Gateway）",
        "description_en": "Feishu approval transport provider (direct or pam_gateway)",
        "is_sensitive": "false",
    },
    {
        "key": "feishu.pam_gateway.base_url",
        "category": "feishu",
        "value": "'\"\"'::jsonb",
        "data_type": "string",
        "default_value": "'\"\"'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "Feishu PAM Gateway 服务基础 URL",
        "description_en": "Base URL for Feishu PAM Gateway",
        "is_sensitive": "false",
    },
    {
        "key": "feishu.pam_gateway.expected_upn",
        "category": "feishu",
        "value": "'\"\"'::jsonb",
        "data_type": "string",
        "default_value": "'\"\"'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "PAM Gateway 回调事件 Bearer token 校验期望的调用方 UPN",
        "description_en": "Expected caller UPN when verifying PAM Gateway callback tokens",
        "is_sensitive": "false",
    },
    {
        "key": "feishu.pam_gateway.refresh_token_enc",
        "category": "feishu",
        "value": "'\"\"'::jsonb",
        "data_type": "string",
        "default_value": "'\"\"'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "Feishu PAM Gateway OAuth 轮换 Refresh Token（AEAD 加密存储）",
        "description_en": "Encrypted Feishu PAM Gateway rotating OAuth refresh token",
        "is_sensitive": "true",
    },
    {
        "key": "feishu.pam_gateway.access_token_enc",
        "category": "feishu",
        "value": "'\"\"'::jsonb",
        "data_type": "string",
        "default_value": "'\"\"'::jsonb",
        "min_value": "NULL",
        "max_value": "NULL",
        "description_zh": "Feishu PAM Gateway OAuth 短期 Access Token（AEAD 加密缓存）",
        "description_en": "Encrypted Feishu PAM Gateway short-lived OAuth access token",
        "is_sensitive": "true",
    },
    {
        "key": "feishu.pam_gateway.access_expires_at",
        "category": "feishu",
        "value": "to_jsonb(0)",
        "data_type": "int",
        "default_value": "to_jsonb(0)",
        "min_value": "to_jsonb(0)",
        "max_value": "to_jsonb(9999999999)",
        "description_zh": "Feishu PAM Gateway 当前 Access Token 过期时间戳（秒）",
        "description_en": "Expiry epoch timestamp (seconds) of the cached PAM Gateway access token",
        "is_sensitive": "false",
    },
]

_PARAM_INSERT_SQL = """
INSERT INTO system_parameters (
    id, key, category, value, data_type, default_value, min_value, max_value,
    unit, description_zh, description_en, is_sensitive, updated_by_id,
    created_at, updated_at
) VALUES (
    gen_random_uuid(), '{key}', '{category}',
    {value}, '{data_type}', {default_value}, {min_value}, {max_value}, NULL,
    '{description_zh}', '{description_en}', {is_sensitive}, NULL, now(), now()
)
ON CONFLICT (key) DO NOTHING
"""


def upgrade() -> None:
    op.create_table(
        "feishu_gateway_events",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("event_id", sa.String(length=256), nullable=False),
        sa.Column(
            "event_type",
            sa.String(length=64),
            nullable=False,
            server_default="approval_instance",
        ),
        sa.Column("approval_code", sa.String(length=64), nullable=True),
        sa.Column("instance_code", sa.String(length=64), nullable=True),
        sa.Column(
            "status",
            sa.String(length=20),
            nullable=False,
            server_default="processing",
        ),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("processed_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.UniqueConstraint("event_id", name="uq_feishu_gateway_events_event_id"),
    )
    op.create_index(
        "ix_feishu_gateway_events_event_id",
        "feishu_gateway_events",
        ["event_id"],
    )
    op.create_index(
        "ix_feishu_gateway_events_instance_code",
        "feishu_gateway_events",
        ["instance_code"],
    )

    for param in _PARAMETERS:
        op.execute(_PARAM_INSERT_SQL.format(**param))


def downgrade() -> None:
    keys = ", ".join(f"'{p['key']}'" for p in _PARAMETERS)
    op.execute(f"DELETE FROM system_parameters WHERE key IN ({keys})")
    op.drop_index("ix_feishu_gateway_events_instance_code", table_name="feishu_gateway_events")
    op.drop_index("ix_feishu_gateway_events_event_id", table_name="feishu_gateway_events")
    op.drop_table("feishu_gateway_events")
