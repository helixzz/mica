"""Feishu PAM Gateway client for approval workflows.

Handles OAuth2 rotating refresh_token exchange (protected by PostgreSQL advisory
lock and AEAD-encrypted DB storage), SSRF/redirect hardening, approval CRUD,
and approval attachment upload via ``POST /approval/openapi/v2/file/upload``.
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import logging
import socket
import time
from typing import Any
from urllib.parse import quote, urlparse

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import decrypt, encrypt
from app.services.feishu.client import (
    MAX_DOWNLOAD_BYTES,
    TOKEN_BUFFER_SECONDS,
    FeishuError,
    _is_trusted_feishu_url,
)
from app.services.system_params import system_params

logger = logging.getLogger("mica.feishu.pam_gateway")

PARAM_PROVIDER = "feishu.approval_provider"
PARAM_BASE_URL = "feishu.pam_gateway.base_url"
PARAM_EXPECTED_UPN = "feishu.pam_gateway.expected_upn"
PARAM_REFRESH_TOKEN_ENC = "feishu.pam_gateway.refresh_token_enc"
PARAM_ACCESS_TOKEN_ENC = "feishu.pam_gateway.access_token_enc"
PARAM_ACCESS_EXPIRES_AT = "feishu.pam_gateway.access_expires_at"

# Fixed 64-bit PostgreSQL advisory lock key for rotating refresh_token exchange.
PAM_TOKEN_REFRESH_LOCK_ID = 0x4D49434150414D01  # "MICAPAM\x01"
MAX_GATEWAY_RESPONSE_BYTES = 4 * 1024 * 1024
_USERINFO_CACHE_TTL_SECONDS = 10.0

# In-process short-lived cache for inbound callback Bearer verification:
# sha256(base_url + "\x00" + token) -> (expires_monotonic, upn)
_userinfo_cache: dict[str, tuple[float, str]] = {}

_BLOCKED_HOSTNAMES = {"localhost", "metadata.google.internal", "metadata"}


def clear_pam_gateway_caches() -> None:
    """Clear in-process callback verification cache (useful in unit tests)."""
    _userinfo_cache.clear()


def _is_forbidden_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    # Only block loopback, link-local (169.254.169.254 cloud metadata), unspecified, multicast.
    # Private RFC1918 addresses (e.g. internal corporate gateway 10.x) are intentionally permitted.
    return ip.is_loopback or ip.is_link_local or ip.is_unspecified or ip.is_multicast


def validate_gateway_base_url(url: str, *, allow_http: bool = False) -> str:
    """Validate and normalize a PAM Gateway base URL against SSRF hazards."""
    clean = (url or "").strip().rstrip("/")
    if not clean:
        raise FeishuError("feishu.pam_gateway_url_missing")
    try:
        parsed = urlparse(clean)
    except ValueError as err:
        raise FeishuError("feishu.pam_gateway_url_invalid") from err
    allowed_schemes = ("https", "http") if allow_http else ("https",)
    if parsed.scheme.lower() not in allowed_schemes or not parsed.hostname:
        raise FeishuError("feishu.pam_gateway_url_invalid")
    if parsed.username or parsed.password:
        raise FeishuError("feishu.pam_gateway_url_invalid")
    host = parsed.hostname.lower()
    if host in _BLOCKED_HOSTNAMES or host.endswith(".localhost"):
        raise FeishuError("feishu.pam_gateway_url_blocked")
    # If literal IP, reject loopback / link-local / metadata immediately.
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        if _is_forbidden_ip(host):
            raise FeishuError("feishu.pam_gateway_url_blocked")
        return clean
    # Resolve hostname if DNS is reachable and block loopback/link-local resolutions.
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except OSError:
        # Don't fail config validation if DNS is temporarily unavailable; HTTP connect will fail later.
        return clean
    for info in infos:
        addr = info[4][0]
        if _is_forbidden_ip(addr):
            raise FeishuError("feishu.pam_gateway_url_blocked")
    return clean


def _decrypt_param(raw: object) -> str:
    s = str(raw or "").strip()
    if not s:
        return ""
    return decrypt(s)


async def _set_param_direct(db: AsyncSession, key: str, value: Any) -> None:
    """Update a system parameter row directly (for runtime token rotation)."""
    param = await system_params.get_param(db, key)
    if param is None:
        raise FeishuError(f"system_parameter.not_found:{key}")
    param.value = value
    await db.flush()
    system_params.invalidate(key)


async def get_pam_gateway_config(db: AsyncSession) -> dict[str, Any]:
    """Read raw PAM Gateway config (including decrypted credentials for server use)."""
    provider = str(await system_params.get(db, PARAM_PROVIDER, "direct") or "direct").strip()
    base_url = str(await system_params.get(db, PARAM_BASE_URL, "") or "").strip().rstrip("/")
    expected_upn = str(await system_params.get(db, PARAM_EXPECTED_UPN, "") or "").strip()
    refresh_token = _decrypt_param(await system_params.get(db, PARAM_REFRESH_TOKEN_ENC, ""))
    access_token = _decrypt_param(await system_params.get(db, PARAM_ACCESS_TOKEN_ENC, ""))
    access_expires_at = await system_params.get_int_or(db, PARAM_ACCESS_EXPIRES_AT, 0)
    return {
        "approval_provider": provider if provider in ("direct", "pam_gateway") else "direct",
        "base_url": base_url,
        "expected_upn": expected_upn,
        "refresh_token": refresh_token,
        "access_token": access_token,
        "access_expires_at": int(access_expires_at or 0),
    }


async def save_pam_gateway_credentials(
    db: AsyncSession,
    *,
    refresh_token: str | None = None,
    access_token: str | None = None,
    access_expires_at: int | None = None,
) -> None:
    """Persist encrypted OAuth tokens into system_parameters without writing plaintext audit logs."""
    if refresh_token is not None:
        enc_ref = encrypt(refresh_token.strip()) if refresh_token.strip() else ""
        await _set_param_direct(db, PARAM_REFRESH_TOKEN_ENC, enc_ref)
    if access_token is not None:
        enc_acc = encrypt(access_token.strip()) if access_token.strip() else ""
        await _set_param_direct(db, PARAM_ACCESS_TOKEN_ENC, enc_acc)
    if access_expires_at is not None:
        await _set_param_direct(db, PARAM_ACCESS_EXPIRES_AT, int(access_expires_at))


class FeishuApprovalGatewayClient:
    """Client for IT-managed Feishu PAM Gateway approval APIs."""

    def __init__(
        self,
        db: AsyncSession,
        *,
        base_url_override: str | None = None,
        refresh_token_override: str | None = None,
        persist_rotated: bool = True,
        http_client: httpx.AsyncClient | None = None,
    ) -> None:
        self._db = db
        self._base_url_override = (
            base_url_override.strip().rstrip("/") if base_url_override else None
        )
        self._refresh_token_override = (
            refresh_token_override.strip() if refresh_token_override else None
        )
        self._persist_rotated = persist_rotated and self._refresh_token_override is None
        self._ephemeral_access_token: str | None = None
        self._ephemeral_expires_at: float = 0.0
        self._owns_client = http_client is None
        # Disable automatic 3xx redirects so Bearer credentials are never forwarded across hops.
        self._client = http_client or httpx.AsyncClient(timeout=20.0, follow_redirects=False)

    async def _resolve_base_url(self) -> str:
        if self._base_url_override:
            return validate_gateway_base_url(self._base_url_override)
        cfg = await get_pam_gateway_config(self._db)
        return validate_gateway_base_url(cfg["base_url"])

    async def _exchange_refresh_token(
        self,
        base_url: str,
        refresh_token: str,
    ) -> tuple[str, str, int]:
        try:
            resp = await self._client.post(
                f"{base_url}/oauth/token",
                data={"grant_type": "refresh_token", "refresh_token": refresh_token},
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
        except httpx.HTTPError as err:
            raise FeishuError(f"feishu.pam_gateway_unreachable: {type(err).__name__}") from err
        raw_bytes = resp.content[:MAX_GATEWAY_RESPONSE_BYTES]
        text_body = raw_bytes.decode("utf-8", errors="replace")
        if resp.status_code != 200:
            raise FeishuError(
                f"feishu.pam_oauth_failed: HTTP {resp.status_code}: {text_body[:200]}"
            )
        try:
            data = json.loads(text_body)
        except json.JSONDecodeError as err:
            raise FeishuError(f"feishu.pam_oauth_invalid_json: {text_body[:200]}") from err

        new_access = str(data.get("access_token") or "").strip()
        new_refresh = str(data.get("refresh_token") or "").strip()
        expires_in = int(data.get("expires_in") or 7200)
        if not new_access or not new_refresh:
            raise FeishuError("feishu.pam_oauth_missing_tokens")
        expires_at = int(time.time()) + max(expires_in, 60)
        return new_refresh, new_access, expires_at

    async def _acquire_advisory_lock(self) -> None:
        dialect = self._db.bind.dialect.name if self._db.bind is not None else ""
        if dialect == "postgresql":
            await self._db.execute(
                text("SELECT pg_advisory_xact_lock(:key)"),
                {"key": PAM_TOKEN_REFRESH_LOCK_ID},
            )

    async def _ensure_token(self, *, force_refresh: bool = False) -> tuple[str, str]:
        base_url = await self._resolve_base_url()

        # Ephemeral test path (caller passed a one-off refresh_token in test endpoint)
        if self._refresh_token_override:
            now = time.time()
            if (
                not force_refresh
                and self._ephemeral_access_token
                and now < self._ephemeral_expires_at - TOKEN_BUFFER_SECONDS
            ):
                return base_url, self._ephemeral_access_token
            new_ref, new_acc, exp_at = await self._exchange_refresh_token(
                base_url, self._refresh_token_override
            )
            self._refresh_token_override = new_ref
            self._ephemeral_access_token = new_acc
            self._ephemeral_expires_at = float(exp_at)
            return base_url, new_acc

        cfg = await get_pam_gateway_config(self._db)
        now = int(time.time())
        if (
            not force_refresh
            and cfg["access_token"]
            and cfg["access_expires_at"] - TOKEN_BUFFER_SECONDS > now
        ):
            return base_url, cfg["access_token"]

        if not cfg["refresh_token"]:
            raise FeishuError("feishu.pam_gateway_not_configured")

        # Serialize rotating refresh_token exchange across backend + scheduler workers.
        await self._acquire_advisory_lock()
        # Re-read DB bypassing in-process cache after acquiring lock so we see any peer refresh.
        system_params.invalidate(PARAM_REFRESH_TOKEN_ENC)
        system_params.invalidate(PARAM_ACCESS_TOKEN_ENC)
        system_params.invalidate(PARAM_ACCESS_EXPIRES_AT)
        fresh = await get_pam_gateway_config(self._db)
        now_locked = int(time.time())
        if (
            fresh["access_token"]
            and fresh["access_expires_at"] - TOKEN_BUFFER_SECONDS > now_locked
            and (not force_refresh or fresh["access_token"] != cfg["access_token"])
        ):
            return base_url, fresh["access_token"]

        ref_tok = fresh["refresh_token"]
        if not ref_tok:
            raise FeishuError("feishu.pam_gateway_not_configured")

        new_ref, new_acc, exp_at = await self._exchange_refresh_token(base_url, ref_tok)
        if self._persist_rotated:
            await save_pam_gateway_credentials(
                self._db,
                refresh_token=new_ref,
                access_token=new_acc,
                access_expires_at=exp_at,
            )
            await self._db.commit()
        return base_url, new_acc

    async def _request(
        self,
        method: str,
        path: str,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        for attempt in range(2):
            base_url, token = await self._ensure_token(force_refresh=(attempt > 0))
            headers = {
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json; charset=utf-8",
            }
            try:
                resp = await self._client.request(
                    method,
                    f"{base_url}{path}",
                    json=json_body,
                    params=params,
                    headers=headers,
                )
            except httpx.HTTPError as err:
                raise FeishuError(f"feishu.pam_gateway_unreachable: {type(err).__name__}") from err
            raw_bytes = resp.content[:MAX_GATEWAY_RESPONSE_BYTES]
            text_body = raw_bytes.decode("utf-8", errors="replace")
            try:
                data = json.loads(text_body)
            except Exception as err:
                if resp.status_code == 401 and attempt == 0:
                    continue
                raise FeishuError(
                    f"feishu.api_error: HTTP {resp.status_code}: {text_body[:200]}"
                ) from err

            if (resp.status_code == 401 or data.get("code") == 99991663) and attempt == 0:
                continue
            if resp.status_code >= 400 or data.get("code", 0) != 0:
                raise FeishuError(
                    f"feishu.api_error: {data.get('code', resp.status_code)} {data.get('msg', '')}",
                    code=data.get("code"),
                )
            return data
        raise FeishuError("feishu.api_error: retry_exhausted")

    async def get_userinfo(self) -> dict[str, Any]:
        for attempt in range(2):
            base_url, token = await self._ensure_token(force_refresh=(attempt > 0))
            try:
                resp = await self._client.get(
                    f"{base_url}/oauth/userinfo",
                    headers={"Authorization": f"Bearer {token}"},
                )
            except httpx.HTTPError as err:
                raise FeishuError(f"feishu.pam_gateway_unreachable: {type(err).__name__}") from err
            if resp.status_code == 401 and attempt == 0:
                continue
            if resp.status_code != 200:
                raise FeishuError(f"feishu.pam_userinfo_failed: HTTP {resp.status_code}")
            return dict(resp.json())
        raise FeishuError("feishu.pam_userinfo_failed")

    async def get_approval_me(self) -> dict[str, Any]:
        return await self._request("GET", "/gateway/approval/me")

    async def get_subscriptions(self) -> dict[str, Any]:
        return await self._request("GET", "/gateway/approval/subscriptions")

    async def get_approval_definition(
        self,
        approval_code: str,
        *,
        locale: str = "zh-CN",
    ) -> dict[str, Any]:
        return await self._request(
            "GET",
            f"/open-apis/approval/v4/approvals/{quote(approval_code, safe='')}",
            params={"locale": locale},
        )

    async def upload_approval_file(
        self,
        *,
        filename: str,
        content: bytes,
        file_type: str = "attachment",
        content_type: str = "application/octet-stream",
        approval_code: str | None = None,
    ) -> dict[str, Any]:
        """Upload attachment via PAM Gateway ``/approval/openapi/v2/file/upload``."""
        code_param = (approval_code or "").strip()
        if not code_param:
            code_param = str(
                await system_params.get(self._db, "auth.feishu.approval_code", "") or ""
            ).strip()
        if not code_param:
            raise FeishuError("feishu.approval_code_missing")

        for attempt in range(2):
            base_url, token = await self._ensure_token(force_refresh=(attempt > 0))
            try:
                resp = await self._client.post(
                    f"{base_url}/approval/openapi/v2/file/upload",
                    params={"approval_code": code_param},
                    headers={"Authorization": f"Bearer {token}"},
                    data={"name": filename, "type": file_type},
                    files={"content": (filename, content, content_type)},
                    timeout=60.0,
                )
            except httpx.HTTPError as err:
                raise FeishuError(f"feishu.pam_gateway_unreachable: {type(err).__name__}") from err
            raw_bytes = resp.content[:MAX_GATEWAY_RESPONSE_BYTES]
            text_body = raw_bytes.decode("utf-8", errors="replace")
            try:
                data = json.loads(text_body)
            except Exception as err:
                if resp.status_code == 401 and attempt == 0:
                    continue
                raise FeishuError(
                    f"feishu.upload_failed: HTTP {resp.status_code}: {text_body[:200]}"
                ) from err
            if (resp.status_code == 401 or data.get("code") == 99991663) and attempt == 0:
                continue
            if resp.status_code >= 400 or data.get("code", 0) != 0:
                raise FeishuError(
                    f"feishu.upload_failed: {data.get('code', resp.status_code)} {data.get('msg', '')}",
                    code=data.get("code"),
                )
            return data.get("data") or {}
        raise FeishuError("feishu.upload_failed: retry_exhausted")

    async def create_approval_instance(
        self,
        approval_code: str,
        *,
        form_values: list[dict[str, Any]],
        user_id: str | None = None,
        open_id: str | None = None,
        node_approver_open_id_list: list[dict[str, Any]] | None = None,
        node_approver_user_id_list: list[dict[str, Any]] | None = None,
        uuid: str | None = None,
        allow_resubmit: bool = True,
        forbid_revoke: bool = False,
        title: str = "",
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "approval_code": approval_code,
            "form": json.dumps(form_values, ensure_ascii=False),
            "allow_resubmit": allow_resubmit,
            "forbid_revoke": forbid_revoke,
        }
        if user_id:
            payload["user_id"] = user_id
        elif open_id:
            payload["open_id"] = open_id
        if node_approver_open_id_list:
            payload["node_approver_open_id_list"] = node_approver_open_id_list
        if node_approver_user_id_list:
            payload["node_approver_user_id_list"] = node_approver_user_id_list
        if uuid:
            payload["uuid"] = uuid
        if title:
            payload["title"] = "@i18n@title"
            payload["i18n_resources"] = [
                {
                    "locale": "zh-CN",
                    "is_default": True,
                    "texts": [{"key": "@i18n@title", "value": title}],
                }
            ]
        return await self._request(
            "POST",
            "/open-apis/approval/v4/instances",
            json_body=payload,
        )

    async def get_approval_instance(
        self,
        instance_id: str,
        *,
        locale: str = "zh-CN",
    ) -> dict[str, Any]:
        return await self._request(
            "GET",
            f"/open-apis/approval/v4/instances/{quote(instance_id, safe='')}",
            params={"locale": locale},
        )

    async def list_approval_instances(
        self,
        approval_code: str,
        *,
        start_time_ms: int,
        end_time_ms: int,
        page_size: int = 100,
        page_token: str | None = None,
    ) -> dict[str, Any]:
        params: dict[str, Any] = {
            "approval_code": approval_code,
            "start_time": str(start_time_ms),
            "end_time": str(end_time_ms),
            "page_size": page_size,
        }
        if page_token:
            params["page_token"] = page_token
        return await self._request(
            "GET",
            "/open-apis/approval/v4/instances",
            params=params,
        )

    async def subscribe_approval_events(
        self,
        approval_code: str,
        *,
        receive_url: str | None = None,
    ) -> dict[str, Any]:
        """Register or verify subscription on PAM Gateway."""
        if receive_url:
            return await self._request(
                "POST",
                "/gateway/approval/subscriptions",
                json_body={"approval_code": approval_code, "receive_url": receive_url},
            )
        # If no receive_url is provided, verify existing active subscription via /gateway/approval/subscriptions.
        subs_resp = await self.get_subscriptions()
        items = (subs_resp.get("data") or {}).get("items") or []
        active = [
            it
            for it in items
            if str(it.get("approval_code") or "").upper() == approval_code.upper()
            and int(it.get("active") or 0) == 1
        ]
        if active:
            return {
                "code": 0,
                "already_subscribed": True,
                "subscriptions": active,
            }
        raise FeishuError("feishu.pam_subscription_missing")

    async def download_file(self, url: str) -> tuple[bytes, str]:
        """Download a Feishu signed attachment URL safely (domain + size gated)."""
        clean_url = url.replace("\\u0026", "&")
        if not _is_trusted_feishu_url(clean_url):
            raise FeishuError("feishu.untrusted_download_url")
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as dl:
            async with dl.stream("GET", clean_url) as resp:
                if resp.status_code != 200:
                    raise FeishuError(f"feishu.download_failed: HTTP {resp.status_code}")
                content_type = (
                    resp.headers.get("content-type", "application/octet-stream")
                    .split(";")[0]
                    .strip()
                )
                chunks: list[bytes] = []
                total = 0
                async for chunk in resp.aiter_bytes():
                    total += len(chunk)
                    if total > MAX_DOWNLOAD_BYTES:
                        raise FeishuError("feishu.download_too_large")
                    chunks.append(chunk)
                return b"".join(chunks), content_type

    async def close(self) -> None:
        if self._owns_client:
            await self._client.aclose()


async def verify_gateway_callback_bearer(
    db: AsyncSession,
    bearer_token: str,
    *,
    http_client: httpx.AsyncClient | None = None,
) -> str:
    """Validate an inbound PAM Gateway callback Bearer token against GET /oauth/userinfo
    and enforce constant-time comparison with ``expected_upn``. Returns verified UPN.
    """
    token = (bearer_token or "").strip()
    if not token:
        raise FeishuError("feishu.missing_bearer_token")

    cfg = await get_pam_gateway_config(db)
    expected_upn = cfg["expected_upn"].lower()
    if not expected_upn:
        raise FeishuError("feishu.pam_expected_upn_not_configured")
    base_url = validate_gateway_base_url(cfg["base_url"])

    cache_key = hashlib.sha256(f"{base_url}\x00{token}".encode()).hexdigest()
    now_mono = time.monotonic()
    cached = _userinfo_cache.get(cache_key)
    actual_upn: str | None = None
    if cached and cached[0] > now_mono:
        actual_upn = cached[1]
    else:
        owns = http_client is None
        client = http_client or httpx.AsyncClient(timeout=8.0, follow_redirects=False)
        try:
            resp = await client.get(
                f"{base_url}/oauth/userinfo",
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code != 200:
                raise FeishuError(f"feishu.invalid_gateway_token: HTTP {resp.status_code}")
            body = json.loads(
                resp.content[:MAX_GATEWAY_RESPONSE_BYTES].decode("utf-8", errors="replace")
            )
            actual_upn = str(body.get("upn") or "").strip().lower()
            if not actual_upn:
                raise FeishuError("feishu.userinfo_missing_upn")
            if len(_userinfo_cache) > 256:
                _userinfo_cache.clear()
            _userinfo_cache[cache_key] = (now_mono + _USERINFO_CACHE_TTL_SECONDS, actual_upn)
        except FeishuError:
            raise
        except Exception as err:
            raise FeishuError(f"feishu.userinfo_verify_error: {err}") from err
        finally:
            if owns:
                await client.aclose()

    if not hmac.compare_digest(actual_upn.encode("utf-8"), expected_upn.encode("utf-8")):
        raise FeishuError("feishu.gateway_upn_forbidden")
    return actual_upn
