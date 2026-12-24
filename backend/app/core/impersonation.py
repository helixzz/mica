"""Revocable, HTTP-only impersonation. Business authorization sees only the target."""

import hashlib
import logging
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import HTTPException, Request
from sqlalchemy import delete, event, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app import db as database
from app.models import AuditLog, ImpersonationSession, User
from app.services.api_tokens import relative_path
from app.services.system_params import system_params

PREFIX = "imp_"
STOP_PATH = "/auth/impersonate/stop"


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _audit(admin: User, target: User, session: ImpersonationSession, action: str) -> AuditLog:
    return AuditLog(
        id=uuid4(),
        occurred_at=datetime.now(UTC),
        actor_id=admin.id,
        actor_name=admin.display_name,
        event_type=f"admin.impersonation.{action}",
        resource_type="user",
        resource_id=str(target.id),
        metadata_json={
            "session_id": str(session.id),
            "target_id": str(target.id),
            "target_name": target.display_name,
            "expires_at": session.expires_at.isoformat(),
        },
    )


async def start(db: AsyncSession, admin: User, target_id: UUID, login_exp: int) -> tuple[str, int]:
    target = await db.get(User, target_id)
    if not target or not target.is_active or target.role == "admin" or target.id == admin.id:
        raise HTTPException(403, "impersonation.invalid_target")
    minutes = await system_params.get_int(db, "auth.impersonation_minutes")
    now = datetime.now(UTC)
    expires = min(datetime.fromtimestamp(login_exp, UTC), now + timedelta(minutes=minutes))
    seconds = int((expires - now).total_seconds())
    if seconds <= 0:
        raise HTTPException(401, "impersonation.expired")
    token = PREFIX + secrets.token_urlsafe(32)
    session = ImpersonationSession(
        id=uuid4(),
        token_hash=_digest(token),
        admin_id=admin.id,
        target_id=target.id,
        expires_at=expires,
    )
    await db.execute(delete(ImpersonationSession).where(ImpersonationSession.expires_at <= now))
    db.add_all([session, _audit(admin, target, session, "start")])
    await db.commit()
    return token, seconds


async def resolve(db: AsyncSession, request: Request, token: str) -> User:
    session = await db.scalar(
        select(ImpersonationSession).where(ImpersonationSession.token_hash == _digest(token))
    )
    if not session or session.expires_at <= datetime.now(UTC):
        raise HTTPException(401, "impersonation.expired")
    admin = await db.get(User, session.admin_id)
    target = await db.get(User, session.target_id)
    if (
        not admin
        or not admin.is_active
        or admin.role != "admin"
        or not target
        or not target.is_active
        or target.role == "admin"
    ):
        await db.delete(session)
        await db.commit()
        raise HTTPException(401, "impersonation.expired")

    path = relative_path(request.scope["route"].path)
    if path == STOP_PATH:
        request.state.impersonation = (session, admin)
        return target

    # Persist the attempt before dispatch, including rejected and rolled-back operations.
    entry = _audit(admin, target, session, "request")
    entry.comment = f"{request.method} {path}"
    entry.metadata_json.update(
        {
            "method": request.method,
            "route": path,
            "ids": {k: str(v) for k, v in request.path_params.items() if k.endswith("id")},
        }
    )
    db.add(entry)
    await db.commit()
    request.state.impersonation_audit = entry.id
    if (
        path.startswith(("/admin/", "/saml/"))
        or (path.startswith("/auth/") and path != "/auth/me")
        or (path.startswith("/me/tokens") and request.method != "GET")
    ):
        raise HTTPException(403, "impersonation.forbidden")

    # Bind to this request's DB session only. Keep the effective business actor intact.
    attribution = {
        "admin_id": str(admin.id),
        "admin_name": admin.display_name,
        "session_id": str(session.id),
        "request_audit_id": str(entry.id),
    }

    def attribute_events(sync_session: Session, _context, _instances) -> None:
        for row in sync_session.new:
            if isinstance(row, AuditLog):
                row.metadata_json = {**(row.metadata_json or {}), "impersonation": attribution}

    event.listen(db.sync_session, "before_flush", attribute_events)
    return target


async def stop(db: AsyncSession, request: Request, target: User) -> None:
    context = getattr(request.state, "impersonation", None)
    if not context:
        raise HTTPException(403, "impersonation.forbidden")
    session, admin = context
    await db.delete(session)
    db.add(_audit(admin, target, session, "stop"))
    await db.commit()


class ImpersonationAuditMiddleware:
    """Finish the audit after the request releases its connection, including on errors."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        status = 500

        async def capture(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, capture)
        finally:
            if audit_id := scope.get("state", {}).get("impersonation_audit"):
                try:
                    await record_status(audit_id, status)
                except Exception:
                    logging.exception("Failed to update impersonation audit %s", audit_id)


async def record_status(audit_id: UUID, status: int) -> None:
    # The business transaction may already have rolled back or closed.
    async with database.AsyncSessionLocal() as db:
        await db.execute(
            update(AuditLog)
            .where(AuditLog.id == audit_id)
            .values(metadata_json=AuditLog.metadata_json.concat({"status": status}))
        )
        await db.commit()
