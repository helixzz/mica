from __future__ import annotations

import asyncio
import copy
import json
import time
from decimal import Decimal, InvalidOperation
from typing import cast
from urllib.parse import urlparse
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import AuditLog, Company, Department, JSONValue, SystemParameter, User, UserRole

_MISSING = object()
_FLOAT_LIKE = (int, float, str)


_CACHE_TTL_SECONDS = 30.0


class SystemParamsService:
    """Cached read-through, write-through invalidation with short cross-process TTL."""

    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, JSONValue]] = {}
        self._lock: asyncio.Lock = asyncio.Lock()

    async def _load_param(self, session: AsyncSession, key: str) -> SystemParameter | None:
        return (
            await session.execute(select(SystemParameter).where(SystemParameter.key == key))
        ).scalar_one_or_none()

    async def _require_param(self, session: AsyncSession, key: str) -> SystemParameter:
        param = await self._load_param(session, key)
        if param is None:
            raise HTTPException(404, f"system_parameter.not_found:{key}")
        return param

    async def get_param(self, session: AsyncSession, key: str) -> SystemParameter | None:
        return await self._load_param(session, key)

    def _json_value(self, value: JSONValue | object) -> str:
        try:
            return json.dumps(value, ensure_ascii=False)
        except TypeError:
            return json.dumps(str(value), ensure_ascii=False)

    def _to_decimal(self, value: JSONValue | object, key: str) -> Decimal:
        try:
            return Decimal(str(value))
        except (InvalidOperation, TypeError, ValueError) as exc:
            raise HTTPException(400, f"system_parameter.invalid_numeric:{key}") from exc

    def _normalize_value(self, key: str, data_type: str, value: JSONValue | object) -> JSONValue:
        if data_type == "int":
            if isinstance(value, bool):
                raise HTTPException(400, f"system_parameter.invalid_type:{key}:int")
            if isinstance(value, int):
                return value
            if isinstance(value, str):
                try:
                    return int(value)
                except ValueError as exc:
                    raise HTTPException(400, f"system_parameter.invalid_type:{key}:int") from exc
            raise HTTPException(400, f"system_parameter.invalid_type:{key}:int")
        if data_type == "float":
            if isinstance(value, bool):
                raise HTTPException(400, f"system_parameter.invalid_type:{key}:float")
            if not isinstance(value, _FLOAT_LIKE):
                raise HTTPException(400, f"system_parameter.invalid_type:{key}:float")
            try:
                return float(value)
            except (TypeError, ValueError) as exc:
                raise HTTPException(400, f"system_parameter.invalid_type:{key}:float") from exc
        if data_type == "bool":
            if not isinstance(value, bool):
                raise HTTPException(400, f"system_parameter.invalid_type:{key}:bool")
            return value
        if data_type == "string":
            if not isinstance(value, str):
                raise HTTPException(400, f"system_parameter.invalid_type:{key}:string")
            return value
        if data_type == "decimal":
            return str(self._to_decimal(value, key))
        raise HTTPException(400, f"system_parameter.invalid_data_type:{data_type}")

    def _validate_bounds(
        self,
        key: str,
        data_type: str,
        value: JSONValue,
        min_value: JSONValue | None,
        max_value: JSONValue | None,
    ) -> None:
        if data_type not in {"int", "float", "decimal"}:
            return
        numeric_value = self._to_decimal(value, key)
        if min_value is not None and numeric_value < self._to_decimal(min_value, key):
            raise HTTPException(400, f"system_parameter.below_min:{key}")
        if max_value is not None and numeric_value > self._to_decimal(max_value, key):
            raise HTTPException(400, f"system_parameter.above_max:{key}")

    async def _validate_custom_rules(
        self,
        session: AsyncSession,
        key: str,
        value: JSONValue,
    ) -> None:
        _ = session
        if key == "auth.saml.jit.default_role":
            if not isinstance(value, str) or value not in {role.value for role in UserRole}:
                raise HTTPException(400, "saml.default_role_invalid")
            return
        if key == "auth.saml.group_mapping":
            if not isinstance(value, str):
                raise HTTPException(400, "saml.group_mapping_invalid")
            try:
                payload = json.loads(value)
            except json.JSONDecodeError as exc:
                raise HTTPException(400, "saml.group_mapping_invalid") from exc
            if not isinstance(payload, list):
                raise HTTPException(400, "saml.group_mapping_invalid")
            valid_roles = {role.value for role in UserRole}
            for item in payload:
                if not isinstance(item, dict):
                    raise HTTPException(400, "saml.group_mapping_invalid")
                group = item.get("group")
                role = item.get("role")
                department_code = item.get("department_code")
                if not isinstance(group, str) or not group.strip():
                    raise HTTPException(400, "saml.group_mapping_invalid")
                if not isinstance(role, str) or role not in valid_roles:
                    raise HTTPException(400, "saml.group_mapping_invalid")
                if department_code is not None and not isinstance(department_code, str):
                    raise HTTPException(400, "saml.group_mapping_invalid")
            return
        if key in {
            "auth.saml.idp.sso_url",
            "auth.saml.idp.slo_url",
            "auth.saml.sp.entity_id",
            "auth.saml.sp.acs_url",
        }:
            if isinstance(value, str) and value.strip():
                parsed = urlparse(value)
                if parsed.scheme not in {"http", "https"} or not parsed.netloc:
                    raise HTTPException(400, "saml.misconfigured")
            return
        if key == "feishu.approval_provider":
            if not isinstance(value, str) or value not in {"direct", "pam_gateway"}:
                raise HTTPException(400, "feishu.approval_provider_invalid")
            return
        if key == "feishu.pam_gateway.base_url":
            if isinstance(value, str) and value.strip():
                from app.services.feishu.client import FeishuError
                from app.services.feishu.pam_gateway import validate_gateway_base_url

                try:
                    validate_gateway_base_url(value)
                except FeishuError as exc:
                    raise HTTPException(400, str(exc)) from exc
            return
        if key == "auth.saml.jit.default_company_code":
            if isinstance(value, str) and value.strip():
                company = (
                    await session.execute(
                        select(Company).where(
                            Company.code == value.strip(),
                            Company.is_deleted.is_(False),
                            Company.is_enabled.is_(True),
                        )
                    )
                ).scalar_one_or_none()
                if company is None:
                    raise HTTPException(400, "saml.company_code_not_found")
            return
        if key == "auth.saml.jit.default_department_code":
            if isinstance(value, str) and value.strip():
                dept = (
                    await session.execute(
                        select(Department).where(
                            Department.code == value.strip(),
                            Department.is_deleted.is_(False),
                            Department.is_enabled.is_(True),
                        )
                    )
                ).scalar_one_or_none()
                if dept is None:
                    raise HTTPException(400, "saml.department_code_not_found")
            return

    async def get(
        self, session: AsyncSession, key: str, default: JSONValue | object = None
    ) -> JSONValue | object:
        now = time.monotonic()
        entry = self._cache.get(key)
        if entry is not None and now - entry[0] < _CACHE_TTL_SECONDS:
            return copy.deepcopy(entry[1])

        async with self._lock:
            now = time.monotonic()
            entry = self._cache.get(key)
            if entry is not None and now - entry[0] < _CACHE_TTL_SECONDS:
                return copy.deepcopy(entry[1])
            param = await self._load_param(session, key)
            if param is None:
                return default
            self._cache[key] = (now, copy.deepcopy(param.value))
            return copy.deepcopy(param.value)

    async def get_int_or(self, session: AsyncSession, key: str, default: int) -> int:
        value = await self.get(session, key, default)
        if isinstance(value, bool) or not isinstance(value, int):
            return default
        return value

    async def get_int(self, session: AsyncSession, key: str) -> int:
        value = await self.get(session, key, _MISSING)
        if value is _MISSING or isinstance(value, bool) or not isinstance(value, int):
            raise HTTPException(500, f"system_parameter.invalid_int:{key}")
        return value

    async def get_bool(self, session: AsyncSession, key: str) -> bool:
        value = await self.get(session, key, _MISSING)
        if value is _MISSING or not isinstance(value, bool):
            raise HTTPException(500, f"system_parameter.invalid_bool:{key}")
        return value

    async def get_bool_or(self, session: AsyncSession, key: str, default: bool) -> bool:
        value = await self.get(session, key, default)
        if not isinstance(value, bool):
            return default
        return value

    async def get_decimal(self, session: AsyncSession, key: str) -> Decimal:
        value = await self.get(session, key, _MISSING)
        if value is _MISSING:
            raise HTTPException(500, f"system_parameter.invalid_decimal:{key}")
        try:
            return Decimal(str(cast(JSONValue, value)))
        except (InvalidOperation, TypeError, ValueError) as exc:
            raise HTTPException(500, f"system_parameter.invalid_decimal:{key}") from exc

    async def get_all(
        self, session: AsyncSession, category: str | None = None
    ) -> list[SystemParameter]:
        stmt = select(SystemParameter).order_by(SystemParameter.category, SystemParameter.key)
        if category:
            stmt = stmt.where(SystemParameter.category == category)
        return list((await session.execute(stmt)).scalars().all())

    async def _write_audit_log(
        self,
        session: AsyncSession,
        *,
        key: str,
        old_value: JSONValue,
        new_value: JSONValue,
        updated_by_id: str,
        event_type: str,
        is_sensitive: bool = False,
    ) -> None:
        actor = await session.get(User, UUID(updated_by_id))
        logged_old = "***REDACTED***" if is_sensitive else old_value
        logged_new = "***REDACTED***" if is_sensitive else new_value
        session.add(
            AuditLog(
                actor_id=UUID(updated_by_id),
                actor_name=actor.display_name if actor else None,
                event_type=event_type,
                resource_type="system_parameter",
                resource_id=key,
                metadata_json={
                    "key": key,
                    "old_value": logged_old,
                    "new_value": logged_new,
                },
                comment=(
                    f"system_parameter.{key} changed"
                    if is_sensitive
                    else (
                        f"system_parameter.{key} changed from "
                        f"{self._json_value(logged_old)} to {self._json_value(logged_new)}"
                    )
                ),
            )
        )

    async def _apply_update(
        self,
        session: AsyncSession,
        key: str,
        value: JSONValue | object,
        updated_by_id: str,
        *,
        event_type: str,
    ) -> SystemParameter:
        param = await self._require_param(session, key)
        new_value = self._normalize_value(key, param.data_type, value)
        self._validate_bounds(key, param.data_type, new_value, param.min_value, param.max_value)
        await self._validate_custom_rules(session, key, new_value)
        old_value = copy.deepcopy(param.value)
        param.value = new_value
        param.updated_by_id = UUID(updated_by_id)
        await self._write_audit_log(
            session,
            key=key,
            old_value=old_value,
            new_value=new_value,
            updated_by_id=updated_by_id,
            event_type=event_type,
            is_sensitive=bool(param.is_sensitive),
        )
        await session.flush()
        self.invalidate(key)
        return param

    async def update(
        self, session: AsyncSession, key: str, value: JSONValue | object, updated_by_id: str
    ) -> SystemParameter:
        return await self._apply_update(
            session,
            key,
            value,
            updated_by_id,
            event_type="admin.system_parameter.updated",
        )

    async def reset(self, session: AsyncSession, key: str, updated_by_id: str) -> SystemParameter:
        param = await self._require_param(session, key)
        return await self._apply_update(
            session,
            key,
            copy.deepcopy(param.default_value),
            updated_by_id,
            event_type="admin.system_parameter.reset",
        )

    def invalidate(self, key: str | None = None) -> None:
        if key is None:
            self._cache.clear()
            return
        _ = self._cache.pop(key, None)


system_params = SystemParamsService()


async def notification_enabled(db: AsyncSession, key: str) -> bool:
    raw = await system_params.get(db, f"notification.{key}_enabled", True)
    if isinstance(raw, bool):
        return raw
    return str(raw).lower() in ("true", "1")
