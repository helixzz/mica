"""Short-lived administrator impersonation sessions."""

import sqlalchemy as sa
from alembic import op

revision = "0079"
down_revision = "0078"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "impersonation_sessions",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column(
            "admin_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "target_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.execute("""
        INSERT INTO system_parameters
        (id, key, category, value, data_type, default_value, min_value, max_value,
         unit, description_zh, description_en, is_sensitive, created_at, updated_at)
        VALUES (gen_random_uuid(), 'auth.impersonation_minutes', 'auth', '15', 'int', '15',
                '1', '60', 'minutes', '管理员切换用户身份的有效期（不超过原登录有效期）',
                'Impersonation duration, capped by the original login expiry', false, now(), now())
    """)


def downgrade() -> None:
    op.execute("DELETE FROM system_parameters WHERE key = 'auth.impersonation_minutes'")
    op.drop_table("impersonation_sessions")
