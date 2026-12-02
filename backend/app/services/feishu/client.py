from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
from typing import Any
from urllib.parse import urlparse

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.system_params import system_params

logger = logging.getLogger("mica.feishu")

FEISHU_BASE_URL = "https://open.feishu.cn"
FEISHU_APPROVAL_UPLOAD_URL = "https://www.feishu.cn/approval/openapi/v2/file/upload"
TOKEN_BUFFER_SECONDS = 300
MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024

_ALLOWED_DOWNLOAD_SUFFIXES = (
    ".feishucdn.com",
    ".feishu.cn",
    ".larkoffice.com",
    ".larksuite.com",
    ".larksuitecdn.com",
    ".byteimg.com",
)


def _is_trusted_feishu_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return any(host.endswith(suffix) for suffix in _ALLOWED_DOWNLOAD_SUFFIXES)


class FeishuClient:
    def __init__(self, db: AsyncSession) -> None:
        self._db = db
        self._token: str | None = None
        self._token_expires_at: float = 0
        self._client = httpx.AsyncClient(base_url=FEISHU_BASE_URL, timeout=20.0)

    async def _ensure_token(self) -> str:
        now = time.time()
        if self._token and now < self._token_expires_at - TOKEN_BUFFER_SECONDS:
            return self._token

        app_id = await system_params.get(self._db, "auth.feishu.app_id", "")
        app_secret = await system_params.get(self._db, "auth.feishu.app_secret", "")
        if not app_id or not app_secret:
            raise FeishuError("feishu.not_configured")

        resp = await self._client.post(
            "/open-apis/auth/v3/tenant_access_token/internal",
            json={"app_id": str(app_id), "app_secret": str(app_secret)},
        )
        text = resp.text
        try:
            data = resp.json()
        except Exception as err:
            raise FeishuError(
                f"feishu.token_failed: HTTP {resp.status_code}: {text[:200]}"
            ) from err
        if data.get("code") != 0:
            raise FeishuError(
                f"feishu.token_failed: {data.get('msg', 'unknown')}",
                code=data.get("code"),
            )

        self._token = data["tenant_access_token"]
        self._token_expires_at = now + data.get("expire", 7200)
        return self._token

    async def _request(
        self,
        method: str,
        path: str,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        token = await self._ensure_token()
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=utf-8",
        }
        resp = await self._client.request(
            method, path, json=json_body, params=params, headers=headers
        )
        text = resp.text
        try:
            data = resp.json()
        except Exception as err:
            raise FeishuError(f"feishu.api_error: HTTP {resp.status_code}: {text[:200]}") from err
        if data.get("code") != 0:
            raise FeishuError(
                f"feishu.api_error: {data.get('code')} {data.get('msg', '')}",
                code=data.get("code"),
            )
        return data

    async def send_card(
        self,
        receive_id_type: str,
        receive_id: str,
        card: dict[str, Any],
    ) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"/open-apis/im/v1/messages?receive_id_type={receive_id_type}",
            json_body={
                "receive_id": receive_id,
                "msg_type": "interactive",
                "content": json.dumps(card, ensure_ascii=False),
            },
        )

    async def get_approval_definition(
        self,
        approval_code: str,
        *,
        locale: str = "zh-CN",
    ) -> dict[str, Any]:
        return await self._request(
            "GET",
            f"/open-apis/approval/v4/approvals/{approval_code}",
            params={"locale": locale},
        )

    async def upload_approval_file(
        self,
        *,
        filename: str,
        content: bytes,
        file_type: str = "attachment",
        content_type: str = "application/octet-stream",
    ) -> dict[str, Any]:
        """Upload one attachment/image to Feishu Approval and return {code, url}."""
        token = await self._ensure_token()
        headers = {"Authorization": f"Bearer {token}"}
        async with httpx.AsyncClient(timeout=60.0) as uploader:
            resp = await uploader.post(
                FEISHU_APPROVAL_UPLOAD_URL,
                headers=headers,
                data={"name": filename, "type": file_type},
                files={"content": (filename, content, content_type)},
            )
        text = resp.text
        try:
            data = resp.json()
        except Exception as err:
            raise FeishuError(
                f"feishu.upload_failed: HTTP {resp.status_code}: {text[:200]}"
            ) from err
        if data.get("code") != 0:
            raise FeishuError(
                f"feishu.upload_failed: {data.get('code')} {data.get('msg', '')}",
                code=data.get("code"),
            )
        return data.get("data") or {}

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
            # Feishu requires title to be an @i18n@ key backed by i18n_resources.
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
            f"/open-apis/approval/v4/instances/{instance_id}",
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

    async def subscribe_approval_events(self, approval_code: str) -> dict[str, Any]:
        return await self._request(
            "POST",
            f"/open-apis/approval/v4/approvals/{approval_code}/subscribe",
        )

    async def download_file(self, url: str) -> tuple[bytes, str]:
        """Download a Feishu signed attachment URL safely (domain + size gated)."""
        # Feishu sometimes escapes '&' as '\\u0026' inside serialized JSON strings.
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

    async def get_user_by_open_id(self, open_id: str) -> dict[str, Any] | None:
        try:
            data = await self._request(
                "GET",
                f"/open-apis/contact/v3/users/{open_id}?user_id_type=open_id",
            )
            user = data.get("data", {}).get("user")
            return user if isinstance(user, dict) else None
        except FeishuError as e:
            logger.warning("feishu: get_user_by_open_id failed for %s: %s", open_id, e)
            return None

    async def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        try:
            data = await self._request(
                "GET",
                f"/open-apis/user/v4/batch_get?emails={email}",
            )
            users = data.get("data", {}).get("email_users", {})
            user_list = users.get(email, [])
            return user_list[0] if user_list else None
        except FeishuError:
            return None

    async def close(self) -> None:
        await self._client.aclose()

    @staticmethod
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


class FeishuError(Exception):
    def __init__(self, message: str, *, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code
