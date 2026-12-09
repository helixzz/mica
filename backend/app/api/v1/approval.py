from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import APPROVER_ROLES, FULL_ACCESS_ROLES
from app.core.security import CurrentUser, require_roles
from app.db import get_db
from app.models import ApprovalBizType, ApprovalTask, UserRole, user_cost_centers
from app.schemas import (
    ApprovalInstanceOut,
    ApprovalPreviewIn,
    ApprovalPreviewOut,
    ApprovalTaskOut,
    PRDecisionIn,
)
from app.services import approval as svc
from app.services import purchase as purchase_svc

router = APIRouter()


@router.get("/approval/pending", response_model=list[ApprovalTaskOut], tags=["approval"])
async def my_pending(user: CurrentUser, db: Annotated[AsyncSession, Depends(get_db)]):
    from sqlalchemy import select

    from app.models import Contract, PaymentSchedule, PurchaseRequisition

    tasks = await svc.list_pending_tasks_for_user(db, user)
    pr_ids = {
        t.instance.biz_id
        for t in tasks
        if t.instance
        and t.instance.biz_type in ("PR", ApprovalBizType.PURCHASE_REQUISITION.value)
        and t.instance.biz_id is not None
    }
    bill_ids = {
        t.instance.biz_id
        for t in tasks
        if t.instance
        and t.instance.biz_type == ApprovalBizType.RECURRING_BILL.value
        and t.instance.biz_id is not None
    }
    pr_currency_map: dict[UUID, str] = {}
    if pr_ids:
        rows = (
            await db.execute(
                select(PurchaseRequisition.id, PurchaseRequisition.currency).where(
                    PurchaseRequisition.id.in_(pr_ids)
                )
            )
        ).all()
        pr_currency_map = {row[0]: row[1] for row in rows}
    if bill_ids:
        bill_rows = (
            await db.execute(
                select(PaymentSchedule.id, Contract.currency)
                .join(Contract, Contract.id == PaymentSchedule.contract_id)
                .where(PaymentSchedule.id.in_(bill_ids))
            )
        ).all()
        for sid, cur in bill_rows:
            pr_currency_map[sid] = cur

    result = []
    for t in tasks:
        out = ApprovalTaskOut.model_validate(t)
        if t.instance:
            out.biz_id = t.instance.biz_id
            out.biz_number = t.instance.biz_number
            out.biz_title = t.instance.title
            out.biz_amount = t.instance.amount
            out.biz_currency = pr_currency_map.get(t.instance.biz_id, "CNY")
            if hasattr(t.instance, "submitter") and t.instance.submitter:
                out.submitter_name = t.instance.submitter.display_name
        result.append(out)
    return result


@router.get("/approval/history", response_model=list[ApprovalTaskOut], tags=["approval"])
async def my_approval_history(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    limit: int = 50,
):
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload

    from app.models import ApprovalInstance, PurchaseRequisition

    stmt = (
        select(ApprovalTask)
        .where(
            ApprovalTask.assignee_id == user.id,
            ApprovalTask.status != "pending",
        )
        .options(selectinload(ApprovalTask.instance).selectinload(ApprovalInstance.submitter))
        .order_by(ApprovalTask.acted_at.desc().nullslast(), ApprovalTask.assigned_at.desc())
        .limit(min(max(limit, 1), 200))
    )
    tasks = list((await db.execute(stmt)).scalars().all())
    pr_ids = {
        t.instance.biz_id
        for t in tasks
        if t.instance
        and t.instance.biz_type in ("PR", ApprovalBizType.PURCHASE_REQUISITION.value)
        and t.instance.biz_id is not None
    }
    pr_currency_map: dict[UUID, str] = {}
    if pr_ids:
        rows = (
            await db.execute(
                select(PurchaseRequisition.id, PurchaseRequisition.currency).where(
                    PurchaseRequisition.id.in_(pr_ids)
                )
            )
        ).all()
        pr_currency_map = {row[0]: row[1] for row in rows}

    result = []
    for t in tasks:
        out = ApprovalTaskOut.model_validate(t)
        if t.instance:
            out.biz_id = t.instance.biz_id
            out.biz_number = t.instance.biz_number
            out.biz_title = t.instance.title
            out.biz_amount = t.instance.amount
            out.biz_currency = pr_currency_map.get(t.instance.biz_id, "CNY")
            if hasattr(t.instance, "submitter") and t.instance.submitter:
                out.submitter_name = t.instance.submitter.display_name
        result.append(out)
    return result


@router.get(
    "/approval/instances/by-biz", response_model=ApprovalInstanceOut | None, tags=["approval"]
)
async def get_by_biz(
    biz_type: str,
    biz_id: str,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    target_uuid = UUID(biz_id)
    if biz_type in ("PR", ApprovalBizType.PURCHASE_REQUISITION.value):
        await purchase_svc.get_pr(db, user, target_uuid)
    elif biz_type == ApprovalBizType.RECURRING_BILL.value:
        from app.models import PaymentSchedule
        from app.services import flow as flow_svc

        sched = await db.get(PaymentSchedule, target_uuid)
        if sched is None or sched.contract_id is None:
            return None
        await flow_svc.get_contract(db, sched.contract_id, actor=user)
    elif user.role not in FULL_ACCESS_ROLES:
        raise HTTPException(403, "insufficient_role")
    inst = await svc.get_instance_for_biz(db, biz_type, target_uuid)
    if inst is None:
        return None
    return ApprovalInstanceOut.model_validate(inst)


@router.post(
    "/approval/tasks/{task_id}/action", response_model=ApprovalInstanceOut, tags=["approval"]
)
async def act_on_task(
    task_id: UUID,
    payload: PRDecisionIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles(*APPROVER_ROLES)),
    ],
):
    task = await db.get(ApprovalTask, task_id)
    if task is None:
        raise HTTPException(404, "approval.task_not_found")
    instance = await svc.act_on_task(
        db,
        user,
        task.instance_id,
        payload.action,
        payload.comment,
        return_target=payload.return_target,
    )
    await db.commit()
    await db.refresh(instance)
    return ApprovalInstanceOut.model_validate(instance)


@router.post("/approval/preview", response_model=ApprovalPreviewOut, tags=["approval"])
async def preview_approval(
    payload: ApprovalPreviewIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ApprovalPreviewOut:
    from sqlalchemy import select

    requester_id = payload.requester_id
    department_id = payload.department_id
    cost_center_id = payload.cost_center_id

    if user.role == UserRole.REQUESTER.value:
        requester_id = user.id
        department_id = user.department_id
        if cost_center_id is not None:
            allowed_cc = set(
                (
                    await db.execute(
                        select(user_cost_centers.c.cost_center_id).where(
                            user_cost_centers.c.user_id == user.id
                        )
                    )
                )
                .scalars()
                .all()
            )
            if cost_center_id not in allowed_cc:
                raise HTTPException(403, "cost_center.not_allowed")

    preview = await svc.preview_for_pr(
        db,
        submitter=user,
        biz_type=payload.biz_type,
        amount=payload.amount,
        requester_id=requester_id,
        department_id=department_id,
        cost_center_id=cost_center_id,
    )
    return ApprovalPreviewOut.model_validate(preview)
