from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.services.feishu.client import FeishuClient
from app.services.feishu.pam_gateway import (
    PARAM_PROVIDER,
    FeishuApprovalGatewayClient,
)


async def get_approval_client(
    db: AsyncSession,
) -> FeishuClient | FeishuApprovalGatewayClient:
    """Return the configured approval transport client (``direct`` or ``pam_gateway``).

    IM messaging, interactive card callbacks, and contact directory fallbacks remain
    on :class:`FeishuClient`.
    """
    from app.services.system_params import system_params

    provider = str(await system_params.get(db, PARAM_PROVIDER, "direct") or "direct").strip()
    if provider == "pam_gateway":
        return FeishuApprovalGatewayClient(db)
    return FeishuClient(db)


__all__ = [
    "FeishuApprovalGatewayClient",
    "FeishuClient",
    "get_approval_client",
]


__all__ = ["FeishuClient"]
