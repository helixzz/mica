from __future__ import annotations

import json
import logging
from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import FeishuGatewayEvent
from app.services.feishu.client import FeishuError
from app.services.feishu.pam_gateway import (
    get_pam_gateway_config,
    verify_gateway_callback_bearer,
)
from app.services.feishu.webhooks import (
    extract_instance_code_from_gateway_payload,
    parse_approval_callback,
    parse_url_verification,
    verify_signature,
)
from app.services.system_params import system_params

logger = logging.getLogger("mica.feishu.webhook")

router = APIRouter(prefix="/feishu", tags=["feishu"])

_MAX_GATEWAY_BODY_BYTES = 1024 * 1024  # 1 MiB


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


@router.post("/gateway/events")
async def feishu_pam_gateway_events(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    """Receive approval event deliveries from Feishu PAM Gateway.

    Protocol requirements:
    - Authenticate Authorization: Bearer <token> via GET /oauth/userinfo + expected_upn
    - Enforce X-FHG-Event-ID idempotency (failed processing deletes/marks failed so
      gateway retries up to 8 times)
    - Return 2xx ONLY after business processing succeeds; non-2xx triggers retry.
    """
    authz = (request.headers.get("authorization") or "").strip()
    if not authz.lower().startswith("bearer "):
        raise HTTPException(401, "feishu.missing_bearer_token")
    bearer_token = authz[7:].strip()
    if not bearer_token:
        raise HTTPException(401, "feishu.missing_bearer_token")

    cfg = await get_pam_gateway_config(db)
    if not cfg["base_url"] or not cfg["expected_upn"]:
        raise HTTPException(503, "feishu.pam_gateway_not_configured")

    try:
        caller_upn = await verify_gateway_callback_bearer(db, bearer_token)
    except FeishuError as err:
        msg = str(err)
        if "not_configured" in msg:
            raise HTTPException(503, msg) from err
        if "forbidden" in msg:
            raise HTTPException(403, msg) from err
        raise HTTPException(401, msg) from err

    event_id = (request.headers.get("x-fhg-event-id") or "").strip()
    if not event_id or len(event_id) > 256 or any(ord(c) < 0x20 for c in event_id):
        raise HTTPException(400, "feishu.invalid_event_id")

    event_type = (request.headers.get("x-fhg-event-type") or "approval_instance").strip()
    if len(event_type) > 64 or any(ord(c) < 0x20 for c in event_type):
        raise HTTPException(400, "feishu.invalid_event_type")

    body_bytes = await request.body()
    if len(body_bytes) > _MAX_GATEWAY_BODY_BYTES:
        raise HTTPException(413, "feishu.payload_too_large")
    try:
        body: dict[str, Any] = json.loads(body_bytes)
    except json.JSONDecodeError as err:
        raise HTTPException(400, "feishu.invalid_body") from err
    if not isinstance(body, dict):
        raise HTTPException(400, "feishu.invalid_body")

    configured_code = str(
        await system_params.get(db, "auth.feishu.approval_code", "") or ""
    ).strip()
    approval_code = str(body.get("approval_code") or "").strip()
    if configured_code and approval_code and approval_code.upper() != configured_code.upper():
        return {"ok": True, "event_id": event_id, "ignored": True}

    instance_code = extract_instance_code_from_gateway_payload(body)

    # Acquire idempotency claim row: if already processed, return 200 duplicate.
    # If an earlier attempt failed, allow retry by resetting status='processing'.
    dialect = db.bind.dialect.name if db.bind is not None else ""
    if dialect == "postgresql":
        stmt = (
            pg_insert(FeishuGatewayEvent)
            .values(
                event_id=event_id,
                event_type=event_type,
                approval_code=approval_code or None,
                instance_code=instance_code or None,
                status="processing",
            )
            .on_conflict_do_nothing(index_elements=["event_id"])
            .returning(FeishuGatewayEvent.id)
        )
        inserted_id = (await db.execute(stmt)).scalar_one_or_none()
        if inserted_id is None:
            existing = (
                await db.execute(
                    select(FeishuGatewayEvent).where(FeishuGatewayEvent.event_id == event_id)
                )
            ).scalar_one_or_none()
            if existing is not None and existing.status == "processed":
                return {"ok": True, "event_id": event_id, "duplicate": True}
            if existing is not None:
                existing.status = "processing"
                existing.last_error = None
                await db.flush()
    else:
        existing = (
            await db.execute(
                select(FeishuGatewayEvent).where(FeishuGatewayEvent.event_id == event_id)
            )
        ).scalar_one_or_none()
        if existing is not None:
            if existing.status == "processed":
                return {"ok": True, "event_id": event_id, "duplicate": True}
            existing.status = "processing"
            existing.last_error = None
        else:
            db.add(
                FeishuGatewayEvent(
                    event_id=event_id,
                    event_type=event_type,
                    approval_code=approval_code or None,
                    instance_code=instance_code or None,
                    status="processing",
                )
            )
        await db.flush()

    await db.commit()

    # Run synchronous reconciliation before returning 2xx so PAM Gateway retries on failure.
    try:
        if instance_code and event_type in (
            "approval_instance",
            "approval_task",
            "approval_cc",
            "",
        ):
            await _reconcile_gateway_instance(db, instance_code, body)
        ev_row = (
            await db.execute(
                select(FeishuGatewayEvent).where(FeishuGatewayEvent.event_id == event_id)
            )
        ).scalar_one_or_none()
        if ev_row is not None:
            ev_row.status = "processed"
            ev_row.last_error = None
            ev_row.processed_at = datetime.now(UTC)
            await db.commit()
    except Exception as exc:
        logger.exception(
            "feishu gateway: processing failed event_id=%s instance=%s upn=%s",
            event_id,
            instance_code,
            caller_upn,
        )
        await db.rollback()
        try:
            ev_row = (
                await db.execute(
                    select(FeishuGatewayEvent).where(FeishuGatewayEvent.event_id == event_id)
                )
            ).scalar_one_or_none()
            if ev_row is not None:
                ev_row.status = "failed"
                ev_row.last_error = str(exc)[:500]
                await db.commit()
        except Exception:
            await db.rollback()
        raise HTTPException(502, "feishu.gateway_event_processing_failed") from exc

    return {
        "ok": True,
        "event_id": event_id,
        "event_type": event_type,
        "instance_code": instance_code or None,
    }


async def _reconcile_gateway_instance(
    db: AsyncSession,
    instance_code: str,
    body: dict[str, Any],
) -> None:
    from app.models import FeishuPaymentApproval
    from app.services.feishu.payment_approval import sync_feishu_approval_instance

    tracked = (
        await db.execute(
            select(FeishuPaymentApproval.id).where(
                FeishuPaymentApproval.instance_code == instance_code
            )
        )
    ).scalar_one_or_none()
    if tracked is not None:
        # Must propagate exceptions on failure so gateway sees non-2xx and retries!
        await sync_feishu_approval_instance(db, instance_code)
        return

    parsed = parse_approval_callback(body)
    if parsed:
        await _sync_legacy_payment_from_event(db, parsed)


async def _sync_legacy_payment_from_event(
    db: AsyncSession,
    parsed: dict[str, Any],
) -> None:
    status = parsed.get("status", "")
    instance_id = parsed.get("instance_id", "")
    event_type = parsed.get("event_type", "approval_instance")
    if event_type != "approval_instance" or status not in ("APPROVED", "REJECTED", "CANCELED"):
        return

    from app.models import PaymentRecord, PaymentStatus

    payment_status = (
        PaymentStatus.CONFIRMED.value if status == "APPROVED" else PaymentStatus.CANCELLED.value
    )
    payment = (
        await db.execute(select(PaymentRecord).where(PaymentRecord.transaction_ref == instance_id))
    ).scalar_one_or_none()
    if payment:
        payment.status = payment_status
        await db.commit()
        logger.info(
            "feishu: payment %s status updated to %s via approval callback",
            payment.payment_number,
            payment_status,
        )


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
        await _sync_legacy_payment_from_event(db, parsed)
    except Exception:
        logger.exception("feishu: failed to handle approval callback")
        await db.rollback()
