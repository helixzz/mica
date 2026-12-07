from __future__ import annotations

import io
import logging
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import CurrentUser, require_roles
from app.db import get_db
from app.models import User
from app.services import rfq as svc

logger = logging.getLogger("mica.rfq")

router = APIRouter(tags=["rfq"])


class RFQItemIn(BaseModel):
    item_id: UUID | None = None
    item_name: str
    specification: str | None = None
    qty: Decimal
    uom: str = "EA"


class RFQCreateIn(BaseModel):
    title: str = Field(min_length=1)
    pr_id: UUID | None = None
    deadline: date | None = None
    notes: str | None = None
    items: list[RFQItemIn] = Field(min_length=1)
    supplier_ids: list[UUID] = Field(min_length=1)


class RFQQuoteIn(BaseModel):
    rfq_item_id: UUID
    supplier_id: UUID
    unit_price: Decimal
    currency: str = "CNY"
    delivery_days: int | None = None
    valid_until: date | None = None
    notes: str | None = None


class AwardIn(BaseModel):
    quote_ids: list[UUID]


class RFQOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    rfq_number: str
    title: str
    status: str
    pr_id: UUID | None = None
    deadline: date | None = None
    notes: str | None = None
    created_by_id: UUID
    company_id: UUID
    awarded_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class RFQItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    item_id: UUID | None = None
    item_name: str
    specification: str | None = None
    qty: Decimal
    uom: str


class RFQSupplierOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    supplier_id: UUID
    status: str
    supplier_name: str | None = None


class RFQQuoteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    rfq_item_id: UUID
    supplier_id: UUID
    unit_price: Decimal
    currency: str
    delivery_days: int | None = None
    valid_until: date | None = None
    notes: str | None = None
    is_selected: bool
    supplier_name: str | None = None


class RFQDetailOut(RFQOut):
    pr_number: str | None = None
    items: list[RFQItemOut] = []
    suppliers: list[RFQSupplierOut] = []
    quotes: list[RFQQuoteOut] = []


@router.get("/rfqs", response_model=list[RFQOut])
async def list_rfqs(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    return await svc.list_rfqs(db, user)


@router.get("/rfqs/pending-collection")
async def list_pending_collection(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Outstanding quotations: sent, but some invited supplier has not responded."""
    from app.services import rfq as svc

    return await svc.list_pending_collection(db, user)


@router.get("/rfqs/{rfq_id}", response_model=RFQDetailOut)
async def get_rfq(
    rfq_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.core.scoping import is_rfq_hidden

    if is_rfq_hidden(user):
        raise HTTPException(status_code=403, detail="insufficient_role")
    rfq = await svc.get_rfq(db, rfq_id)
    pr_number: str | None = None
    if rfq.pr_id:
        from app.models import PurchaseRequisition

        pr = await db.get(PurchaseRequisition, rfq.pr_id)
        if pr is not None:
            pr_number = pr.pr_number
    return _to_detail(rfq, pr_number=pr_number)


@router.post("/rfqs", response_model=RFQOut, status_code=201)
async def create_rfq(
    body: RFQCreateIn,
    _user: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    rfq = await svc.create_rfq(db, user, body.model_dump())
    for sid in body.supplier_ids:
        svc._add_rfq_supplier(db, rfq.id, sid)
    await db.commit()

    try:
        from app.models import NotificationCategory, User, UserRole
        from app.services.notifications import create_notification
        from app.services.system_params import notification_enabled

        if await notification_enabled(db, "rfq_created"):
            from sqlalchemy import select

            admin_rows = (
                (
                    await db.execute(
                        select(User.id).where(
                            User.role.in_([UserRole.ADMIN.value, UserRole.PROCUREMENT_MGR.value]),
                            User.is_active.is_(True),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for uid in admin_rows:
                await create_notification(
                    db,
                    user_id=uid,
                    category=NotificationCategory.SYSTEM,
                    title=f"RFQ {rfq.rfq_number} created",
                    body=(
                        f"**RFQ**: {rfq.rfq_number}\n"
                        f"**Title**: {rfq.title}\n"
                        f"**Items**: {len(body.items)} line(s)\n"
                        f"**Suppliers**: {len(body.supplier_ids)} invited\n"
                        f"**Deadline**: {body.deadline or '—'}\n"
                        f"**Created by**: {user.display_name}"
                    ),
                    link_url=f"/rfqs/{rfq.id}",
                    biz_type="rfq",
                    biz_id=rfq.id,
                )
            await db.commit()
    except Exception:
        logger.warning("Failed to send rfq_created notification for rfq=%s", rfq.id, exc_info=True)

    return rfq


@router.get("/rfqs/{rfq_id}/quotation")
async def download_rfq_quotation(
    rfq_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """The quotation sheet sent to suppliers, rendered from the bundled template."""
    from urllib.parse import quote

    from app.core.scoping import is_rfq_hidden
    from app.services import document_templates

    # Same rule as viewing the RFQ: if you cannot see it, you cannot hand its
    # requirements to a supplier.
    if is_rfq_hidden(user):
        raise HTTPException(status_code=403, detail="insufficient_role")

    content, filename = await document_templates.generate_rfq_quotation(db, rfq_id)
    encoded = quote(filename)
    return StreamingResponse(
        io.BytesIO(content),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


@router.post("/rfqs/{rfq_id}/send", response_model=RFQOut)
async def send_rfq(
    rfq_id: UUID,
    _user: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    rfq = await svc.send_rfq(db, rfq_id)
    await db.commit()
    return rfq


class RFQUpdateIn(BaseModel):
    title: str | None = None
    deadline: date | None = None
    notes: str | None = None
    items: list[RFQItemIn] | None = None
    supplier_ids: list[UUID] | None = None


@router.patch("/rfqs/{rfq_id}", response_model=RFQDetailOut)
async def update_rfq(
    rfq_id: UUID,
    body: RFQUpdateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    data: dict = {}
    if body.title is not None:
        data["title"] = body.title
    if body.deadline is not None:
        data["deadline"] = body.deadline
    if body.notes is not None:
        data["notes"] = body.notes
    if body.items is not None:
        data["items"] = [i.model_dump() for i in body.items]
    if body.supplier_ids is not None:
        data["supplier_ids"] = body.supplier_ids
    rfq = await svc.update_rfq(db, rfq_id, data, user)
    return _to_detail(rfq)


@router.post("/rfqs/{rfq_id}/quotes", response_model=RFQQuoteOut, status_code=201)
async def add_quote(
    rfq_id: UUID,
    body: RFQQuoteIn,
    user: Annotated[User, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
    db: Annotated[AsyncSession, Depends(get_db)],
):
    q = await svc.add_quote(db, rfq_id, body.model_dump(), actor=user)
    await db.commit()
    return RFQQuoteOut(
        id=q.id,
        rfq_item_id=q.rfq_item_id,
        supplier_id=q.supplier_id,
        unit_price=q.unit_price,
        currency=q.currency,
        delivery_days=q.delivery_days,
        valid_until=q.valid_until,
        notes=q.notes,
        is_selected=q.is_selected,
    )


@router.post("/rfqs/{rfq_id}/award", response_model=RFQOut)
async def award_quotes(
    rfq_id: UUID,
    body: AwardIn,
    _user: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    rfq = await svc.award_quote(db, rfq_id, [str(qid) for qid in body.quote_ids])
    await db.commit()

    try:
        from app.models import (
            NotificationCategory,
            PurchaseRequisition,
            Supplier,
            User,
            UserRole,
        )
        from app.services.notifications import create_notification
        from app.services.system_params import notification_enabled

        if await notification_enabled(db, "rfq_awarded"):
            from sqlalchemy import select

            recipients: set[str] = set()  # type: ignore[var-annotated]

            winning_supplier_ids = {q.supplier_id for q in rfq.quotes if q.is_selected}

            if winning_supplier_ids:
                supplier_rows = (
                    (
                        await db.execute(
                            select(Supplier).where(Supplier.id.in_(winning_supplier_ids))
                        )
                    )
                    .scalars()
                    .all()
                )
                supplier_emails = [s.contact_email for s in supplier_rows if s.contact_email]
                if supplier_emails:
                    linked_users = (
                        (
                            await db.execute(
                                select(User).where(
                                    User.email.in_(supplier_emails),
                                    User.is_active.is_(True),
                                )
                            )
                        )
                        .scalars()
                        .all()
                    )
                    recipients.update(str(u.id) for u in linked_users)

            if rfq.pr_id:
                pr = await db.get(PurchaseRequisition, rfq.pr_id)
                if pr and pr.requester_id:
                    recipients.add(str(pr.requester_id))

            admin_rows = (
                (
                    await db.execute(
                        select(User.id).where(
                            User.role.in_([UserRole.ADMIN.value, UserRole.PROCUREMENT_MGR.value]),
                            User.is_active.is_(True),
                        )
                    )
                )
                .scalars()
                .all()
            )
            recipients.update(str(uid) for uid in admin_rows)

            awarded_supplier_names = (
                ", ".join(
                    s.name
                    for s in (
                        await db.execute(
                            select(Supplier).where(Supplier.id.in_(winning_supplier_ids))
                        )
                    )
                    .scalars()
                    .all()
                )
                if winning_supplier_ids
                else "N/A"
            )

            from uuid import UUID as _UUID

            for uid_str in recipients:
                await create_notification(
                    db,
                    user_id=_UUID(uid_str),
                    category=NotificationCategory.SYSTEM,
                    title=f"RFQ {rfq.rfq_number} awarded",
                    body=(
                        f"**RFQ**: {rfq.rfq_number}\n"
                        f"**Title**: {rfq.title}\n"
                        f"**Awarded to**: {awarded_supplier_names}\n"
                        f"**Awarded at**: {rfq.awarded_at}\n"
                        f"**Awarded by**: {user.display_name}"
                    ),
                    link_url=f"/rfqs/{rfq.id}",
                    biz_type="rfq",
                    biz_id=rfq.id,
                )
            await db.commit()
    except Exception:
        logger.warning("Failed to send rfq_awarded notification for rfq=%s", rfq.id, exc_info=True)

    return rfq


@router.delete("/rfqs/{rfq_id}", status_code=204)
async def delete_rfq(
    rfq_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    await svc.delete_rfq(db, rfq_id)


def _to_detail(rfq, *, pr_number: str | None = None) -> dict:
    return {
        "id": rfq.id,
        "rfq_number": rfq.rfq_number,
        "title": rfq.title,
        "status": rfq.status,
        "pr_id": rfq.pr_id,
        "pr_number": pr_number,
        "deadline": rfq.deadline,
        "notes": rfq.notes,
        "created_by_id": rfq.created_by_id,
        "company_id": rfq.company_id,
        "awarded_at": rfq.awarded_at,
        "created_at": rfq.created_at,
        "updated_at": rfq.updated_at,
        "items": [
            {
                "id": i.id,
                "item_id": i.item_id,
                "item_name": i.item_name,
                "specification": i.specification,
                "qty": i.qty,
                "uom": i.uom,
            }
            for i in rfq.items
        ],
        "suppliers": [
            {
                "id": s.id,
                "supplier_id": s.supplier_id,
                "status": s.status,
                "supplier_name": getattr(s.supplier, "name", None),
            }
            for s in rfq.suppliers
        ],
        "quotes": [
            {
                "id": q.id,
                "rfq_item_id": q.rfq_item_id,
                "supplier_id": q.supplier_id,
                "unit_price": q.unit_price,
                "currency": q.currency,
                "delivery_days": q.delivery_days,
                "valid_until": q.valid_until,
                "notes": q.notes,
                "is_selected": q.is_selected,
                "supplier_name": getattr(q.supplier, "name", None),
            }
            for q in rfq.quotes
        ],
    }
