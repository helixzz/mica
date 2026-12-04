from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import CurrentUser
from app.db import get_db
from app.services.preview import PreviewEntityType, get_entity_preview

router = APIRouter(prefix="/preview", tags=["preview"])


@router.get("/{entity_type}/{entity_id}")
async def get_preview(
    entity_type: PreviewEntityType,
    entity_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> dict[str, Any]:
    return await get_entity_preview(db, user, entity_type, entity_id)
