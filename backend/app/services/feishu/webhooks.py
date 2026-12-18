from __future__ import annotations

import hashlib
import hmac
import logging
from typing import Any

logger = logging.getLogger("mica.feishu.webhooks")


def verify_signature(
    timestamp: str,
    nonce: str,
    body: bytes,
    signature: str,
    app_secret: str,
) -> bool:
    raw = f"{timestamp}{nonce}{app_secret}{body.decode('utf-8')}"
    expected = hashlib.sha256(raw.encode("utf-8")).hexdigest()
    return hmac.compare_digest(expected, signature)


def parse_approval_callback(body: dict[str, Any]) -> dict[str, Any] | None:
    event = body.get("event", {})
    if not isinstance(event, dict):
        return None
    event_type = event.get("type", "")
    if event_type not in ("approval_instance", "approval_task", "approval_cc"):
        return None

    instance_code = event.get("approval_code") or body.get("approval_code") or ""
    instance_id = extract_instance_code_from_gateway_payload(body)
    status = event.get("status", "")
    return {
        "event_type": event_type,
        "approval_code": str(instance_code),
        "instance_id": instance_id,
        "status": str(status),
        "raw": event,
    }


def extract_instance_code_from_gateway_payload(body: dict[str, Any]) -> str:
    """Extract instance_code across direct & PAM Gateway event payload layouts."""

    def _pick(obj: Any) -> str:
        if not isinstance(obj, dict):
            return ""
        val = obj.get("instance_code")
        if isinstance(val, str) and val.strip():
            return val.strip()
        sub = obj.get("object")
        if isinstance(sub, dict):
            sval = sub.get("instance_code")
            if isinstance(sval, str) and sval.strip():
                return sval.strip()
        return ""

    for candidate in (body.get("instance"), body.get("event"), body):
        code = _pick(candidate)
        if code:
            return code
    return ""


def parse_url_verification(body: dict[str, Any]) -> str | None:
    if body.get("type") == "url_verification":
        return body.get("challenge", "")
    return None
