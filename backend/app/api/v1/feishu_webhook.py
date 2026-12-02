from __future__ import annotations

import json
import logging
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.services.feishu.webhooks import (
    parse_approval_callback,
    parse_url_verification,
    verify_signature,
)
from app.services.system_params import system_params

logger = logging.getLogger("mica.feishu.webhook")

router = APIRouter(prefix="/feishu", tags=["feishu"])


@router.post("/webhook")
async def feishu_webhook(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    body_bytes = await request.body()
    try:
        body: dict[str, Any] = json.loads(body_bytes)
    except json.JSONDecodeError as err:
        raise HTTPException(400, "feishu.invalid_body") from err

    challenge = parse_url_verification(body)
    if challenge:
        return {"challenge": challenge}

    app_secret_raw = await system_params.get(db, "auth.feishu.app_secret", "")
    app_secret = str(app_secret_raw) if app_secret_raw else ""
    require_signature = await system_params.get_bool_or(
        db, "feishu.webhook_require_signature", True
    )
    if require_signature:
        if not app_secret:
            # Nothing to verify against, and this endpoint can flip payment state,
            # so refuse rather than accept unverifiable callbacks.
            logger.error("feishu: webhook received but app_secret is not configured")
            raise HTTPException(503, "feishu.webhook_not_configured")

        timestamp = request.headers.get("x-lark-request-timestamp", "")
        nonce = request.headers.get("x-lark-request-nonce", "")
        signature = request.headers.get("x-lark-signature", "")
        if not (timestamp and nonce and signature):
            # These headers used to be optional, so omitting them skipped
            # verification entirely — and this endpoint writes payment state.
            logger.warning("feishu: webhook rejected, signature headers missing")
            raise HTTPException(401, "feishu.missing_signature")
        if not verify_signature(timestamp, nonce, body_bytes, signature, app_secret):
            logger.warning("feishu: webhook signature verification failed")
            raise HTTPException(401, "feishu.invalid_signature")

    parsed = parse_approval_callback(body)
    if parsed:
        await _handle_approval_callback(db, parsed)

    return {"code": 0}


async def _handle_approval_callback(
    db: AsyncSession,
    parsed: dict[str, Any],
) -> None:
    status = parsed.get("status", "")
    instance_id = parsed.get("instance_id", "")
    event_type = parsed.get("event_type", "approval_instance")

    if not instance_id:
        return

    # First check if this instance is managed by the structured Feishu payment
    # approval tracker; if so, run full node-level sync (which handles both
    # payment-node confirmation and receipt archiving even while PENDING).
    try:
        from sqlalchemy import select

        from app.models import FeishuPaymentApproval
        from app.services.feishu.payment_approval import sync_feishu_approval_instance

        tracked = (
            await db.execute(
                select(FeishuPaymentApproval.id).where(
                    FeishuPaymentApproval.instance_code == instance_id
                )
            )
        ).scalar_one_or_none()
        if tracked is not None:
            await sync_feishu_approval_instance(db, instance_id)
            return
    except Exception:
        logger.exception("feishu: tracked approval sync failed for %s", instance_id)
        await db.rollback()
        return

    if event_type != "approval_instance" or status not in ("APPROVED", "REJECTED", "CANCELED"):
        return

    logger.info(
        "feishu: approval callback instance=%s status=%s",
        instance_id,
        status,
    )

    try:
        from sqlalchemy import select, update

        from app.models import PaymentRecord, PaymentStatus

        payment_status = (
            PaymentStatus.CONFIRMED.value if status == "APPROVED" else PaymentStatus.CANCELLED.value
        )

        result = await db.execute(
            select(PaymentRecord).where(
                PaymentRecord.transaction_ref == instance_id,
            )
        )
        payment = result.scalar_one_or_none()
        if payment:
            await db.execute(
                update(PaymentRecord)
                .where(PaymentRecord.id == payment.id)
                .values(status=payment_status)
            )
            await db.commit()
            logger.info(
                "feishu: payment %s status updated to %s via approval callback",
                payment.payment_number,
                payment_status,
            )
    except Exception:
        logger.exception("feishu: failed to handle approval callback")
        await db.rollback()
