from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import CurrentUser, require_roles
from app.db import get_db
from app.services.feishu import payment_approval as svc

router = APIRouter(prefix="/feishu/payment-approvals", tags=["feishu"])

_READ_ROLES = ("admin", "procurement_mgr", "it_buyer", "finance_auditor", "dept_manager")
_WRITE_ROLES = ("admin", "procurement_mgr", "it_buyer")


class PaymentApprovalDraftIn(BaseModel):
    schedule_ids: list[UUID] = Field(..., min_length=1, max_length=20)


class PaymentApprovalItemIn(BaseModel):
    schedule_id: UUID
    is_foreign: bool = False
    project_name: str = Field(..., min_length=1, max_length=255)
    fee_attribution: str = Field(default="non_rd", pattern="^(rd|non_rd)$")
    contract_entity: str = Field(..., min_length=1, max_length=128)
    contract_number: str = ""
    amount: Decimal = Field(..., gt=0)
    currency: str = Field(default="CNY", pattern="^(CNY|USD|HKD)$")
    payee_name: str = ""
    payee_bank: str = ""
    payee_bank_account: str = ""
    swift: str = ""
    routing_number: str = ""
    address: str = ""
    notes: str = ""
    has_invoice: bool = False
    invoice_id: UUID | None = None
    auto_generate_payment_form: bool = True
    payment_form_document_id: UUID | None = None
    contract_document_ids: list[UUID] = Field(default_factory=list)
    invoice_document_ids: list[UUID] = Field(default_factory=list)
    other_document_ids: list[UUID] = Field(default_factory=list)
    sync_attachments_to_contract: bool = True


class PaymentApprovalSubmitIn(BaseModel):
    reason: str = Field(..., min_length=1, max_length=2000)
    payment_deadline: date
    node_approvers: dict[str, list[str]] = Field(default_factory=dict)
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=64)
    items: list[PaymentApprovalItemIn] = Field(..., min_length=1, max_length=20)


class PaymentApprovalLinkIn(BaseModel):
    instance_code: str = Field(..., min_length=6, max_length=64)
    schedule_ids: list[UUID] = Field(..., min_length=1, max_length=20)
    # The user has seen the differences listed by POST /link/check and links anyway.
    confirm_differences: bool = False


class PaymentApprovalLinkCheckIn(BaseModel):
    instance_code: str = Field(..., min_length=6, max_length=64)
    schedule_ids: list[UUID] = Field(..., min_length=1, max_length=20)


class PaymentApprovalLinkCheckOut(BaseModel):
    """What differs between a Feishu approval and the instalments it would be linked to."""

    serial_number: str | None
    needs_confirmation: bool
    amount_differs: bool
    approval_totals: dict[str, str]
    schedule_totals: dict[str, str]
    recorded_totals: dict[str, str]
    payee_differs: bool
    approval_payees: list[str]
    schedule_payees: list[str]


@router.get("/metadata")
async def get_metadata(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    refresh: bool = Query(False),
    _guard: Any = Depends(require_roles(*_READ_ROLES)),
) -> dict[str, Any]:
    return await svc.get_payment_approval_metadata(db, user, refresh=refresh)


@router.get("/eligible-schedules")
async def list_eligible_schedules(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    limit: int = Query(200, ge=1, le=500),
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> list[dict[str, Any]]:
    _ = user
    return await svc.list_pending_schedules_for_feishu(db, limit=limit)


@router.post("/draft")
async def prepare_draft(
    payload: PaymentApprovalDraftIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> dict[str, Any]:
    return await svc.prepare_payment_approval_draft(db, user, payload.schedule_ids)


@router.post("")
async def submit_approval(
    payload: PaymentApprovalSubmitIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> dict[str, Any]:
    approval = await svc.submit_payment_approval(
        db,
        user,
        reason=payload.reason,
        payment_deadline=payload.payment_deadline,
        node_approvers=payload.node_approvers,
        idempotency_key=payload.idempotency_key,
        items=[item.model_dump() for item in payload.items],
    )
    return await svc.serialize_feishu_approval(db, approval)


@router.get("")
async def list_approvals(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    contract_id: UUID | None = Query(None),
    po_id: UUID | None = Query(None),
    schedule_id: UUID | None = Query(None),
    business_stage: str | None = Query(None),
    limit: int = Query(100, ge=1, le=200),
    _guard: Any = Depends(require_roles(*_READ_ROLES)),
) -> list[dict[str, Any]]:
    approvals = await svc.list_feishu_approvals(
        db,
        contract_id=contract_id,
        po_id=po_id,
        schedule_id=schedule_id,
        business_stage=business_stage,
        limit=limit,
        actor=user,
    )
    return [await svc.serialize_feishu_approval(db, a) for a in approvals]


@router.get("/unlinked-remote")
async def list_unlinked_remote(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    days: int = Query(90, ge=1, le=365),
    only_mine: bool = Query(True),
    limit: int = Query(40, ge=1, le=100),
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> list[dict[str, Any]]:
    return await svc.list_unlinked_remote_approvals(
        db, user, days=days, only_mine=only_mine, limit=limit
    )


@router.post("/link/check", response_model=PaymentApprovalLinkCheckOut)
async def check_link(
    payload: PaymentApprovalLinkCheckIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> dict[str, Any]:
    _ = user
    return await svc.check_feishu_approval_link(
        db, instance_code=payload.instance_code, schedule_ids=payload.schedule_ids
    )


@router.post("/link")
async def link_existing(
    payload: PaymentApprovalLinkIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> dict[str, Any]:
    approval = await svc.link_existing_feishu_approval(
        db,
        user,
        instance_code=payload.instance_code,
        schedule_ids=payload.schedule_ids,
        confirm_differences=payload.confirm_differences,
    )
    return await svc.serialize_feishu_approval(db, approval)


@router.post("/sync-all")
async def sync_all_pending(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> dict[str, int]:
    _ = user
    return await svc.sync_pending_feishu_approvals(db)


@router.get("/{approval_id}")
async def get_approval(
    approval_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _guard: Any = Depends(require_roles(*_READ_ROLES)),
) -> dict[str, Any]:
    from app.core.scoping import has_full_access

    approval = await svc.get_feishu_approval_by_id(db, approval_id)
    if not has_full_access(user):
        visible = await svc.list_feishu_approvals(db, limit=200, actor=user)
        if approval.id not in {a.id for a in visible}:
            raise HTTPException(403, "insufficient_role")
    return await svc.serialize_feishu_approval(db, approval)


@router.post("/{approval_id}/sync")
async def sync_one(
    approval_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _guard: Any = Depends(require_roles(*_WRITE_ROLES)),
) -> dict[str, Any]:
    _ = user
    approval = await svc.get_feishu_approval_by_id(db, approval_id)
    synced = await svc.sync_feishu_approval_instance(db, approval.instance_code)
    assert synced is not None
    return await svc.serialize_feishu_approval(db, synced)
