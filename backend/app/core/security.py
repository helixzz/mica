"""Security primitives: password hashing, JWT, auth deps."""

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.core import impersonation
from app.db import get_db
from app.models import User
from app.services import api_tokens as api_token_svc

settings = get_settings()

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

# One header carries two credential kinds: a PAT (``mica_pat_...``) or a login
# JWT. Documented as a plain HTTP bearer scheme so ``/api/docs`` can authorize
# with either one.
bearer_scheme = HTTPBearer(
    auto_error=False,
    scheme_name="bearerAuth",
    bearerFormat="PAT or JWT",
    description=(
        "Personal access token (``mica_pat_...``) or a login JWT, "
        "sent as ``Authorization: Bearer <token>``."
    ),
)


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)


def create_access_token(
    subject: str,
    extra: Mapping[str, str] | None = None,
    expire_minutes: int | None = None,
) -> str:
    ttl_minutes = expire_minutes or settings.access_token_expire_minutes
    expire = datetime.now(UTC) + timedelta(minutes=ttl_minutes)
    to_encode = {
        "sub": subject,
        "exp": expire,
        "iat": datetime.now(UTC),
        "type": "access",
    }
    if extra:
        to_encode.update(extra)
    return jwt.encode(to_encode, settings.secret_key, algorithm=settings.jwt_algorithm)


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, settings.secret_key, algorithms=[settings.jwt_algorithm])
    except JWTError as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid_or_expired_token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from e


async def get_current_user(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)] = None,
) -> User:
    """Resolve the request principal from a PAT, login JWT or impersonation session.

    All credential kinds resolve to a ``User`` row, so every role guard,
    field policy and row-level filter downstream stays untouched.
    """
    raw_token = credentials.credentials if credentials else None
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="not_authenticated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if api_token_svc.looks_like_pat(raw_token):
        user, token_row = await api_token_svc.authenticate(
            db, raw_token, client_ip=api_token_svc.client_ip(request)
        )
        await api_token_svc.guard_request(db, request, token_row, user)
        request.state.api_token = token_row
        request.state.api_token_scopes = list(token_row.scopes or [])
        return user

    if raw_token.startswith(impersonation.PREFIX):
        return await impersonation.resolve(db, request, raw_token)

    payload = decode_token(raw_token)
    if payload.get("type") == "access":
        request.state.login_exp = payload.get("exp")
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="auth.invalid_token_payload")

    result = await db.execute(select(User).where(User.id == UUID(user_id)))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="auth.user_not_found_or_inactive")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_roles(*roles: str):
    """Dependency factory: require user to have one of the given roles."""

    async def _dependency(user: CurrentUser) -> User:
        if user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="insufficient_role",
            )
        return user

    return _dependency
