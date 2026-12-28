from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import (
    APPROVER_ROLES,
    PROCUREMENT_EXEC_ROLES,
    PROCUREMENT_TRIAGE_ROLES,
)
from app.core.security import CurrentUser, require_roles
from app.db import get_db
from app.models import User, UserRole
from app.schemas import (
    FulfillmentLinkCreateIn,
    FulfillmentLinkOut,
    FulfillmentLinkUpdateIn,
    POCloseIn,
    POItemOut,
    POItemUpdateIn,
    POListOut,
    POOut,
    PRCancelIn,
    PRConfirmReceiptIn,
    PRConversionPreviewGroup,
    PRConvertIn,
    PRCreateIn,
    PRDecisionIn,
    PREmployeeFulfillmentOut,
    PRITReviewIn,
    PRListOut,
    PROut,
    PRPartialConvertIn,
    PRProcurementReviewIn,
    PRQuoteCandidate,
    PRSaveQuotesIn,
    PRSaveQuotesOut,
    PRUpdateIn,
    SupplementaryForPRItemIn,
    SupplementaryPOItemIn,
)
from app.services import export_excel, export_pdf
from app.services import pr_triage as triage_svc
from app.services import purchase as svc
from app.services.system_params import system_params

router = APIRouter()


class ProxyCandidateOut(BaseModel):
    id: UUID
    display_name: str
    email: str
    role: str
    department_id: UUID | None
    company_id: UUID


@router.get(
    "/purchase-requisitions/proxy-candidates",
    response_model=list[ProxyCandidateOut],
    tags=["purchase"],
)
async def list_proxy_candidates(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[ProxyCandidateOut]:
    allowed = {
        UserRole.ADMIN.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.IT_BUYER.value,
    }
    if user.role not in allowed:
        raise HTTPException(403, "pr.proxy_not_allowed")
    rows = (
        (await db.execute(select(User).where(User.is_active.is_(True)).order_by(User.display_name)))
        .scalars()
        .all()
    )
    return [
        ProxyCandidateOut(
            id=u.id,
            display_name=u.display_name,
            email=u.email,
            role=u.role,
            department_id=u.department_id,
            company_id=u.company_id,
        )
        for u in rows
    ]


@router.get("/purchase-requisitions/my-it-triage-access", tags=["purchase"])
async def get_my_it_triage_access(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.models import PRStatus, PurchaseRequisition

    can_review = await triage_svc.is_user_in_it_triage_pool(db, user)
    if not can_review:
        return {"can_it_triage": False, "pending_count": 0}
    pending_count = int(
        (
            await db.execute(
                select(func.count(PurchaseRequisition.id)).where(
                    PurchaseRequisition.status == PRStatus.PENDING_IT_REVIEW.value
                )
            )
        ).scalar_one()
    )
    return {"can_it_triage": True, "pending_count": pending_count}


@router.get("/purchase-requisitions", response_model=list[PRListOut], tags=["purchase"])
async def list_prs(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    items = await svc.list_prs_for_user(db, user)
    return [PRListOut.model_validate(i) for i in items]


@router.post(
    "/purchase-requisitions",
    response_model=PROut,
    status_code=status.HTTP_201_CREATED,
    tags=["purchase"],
)
async def create_pr(
    payload: PRCreateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await svc.create_pr(db, user, payload)
    return triage_svc.redact_pr_out_for_role(PROut.model_validate(pr), user.role)


@router.get("/purchase-requisitions/{pr_id}", response_model=PROut, tags=["purchase"])
async def get_pr(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await svc.get_pr(db, user, pr_id)
    out = await triage_svc.attach_pr_current_approver(db, PROut.model_validate(pr))
    out.can_it_triage = (
        out.status == "pending_it_review" and await triage_svc.is_user_in_it_triage_pool(db, user)
    )
    return triage_svc.redact_pr_out_for_role(out, user.role)


@router.get("/purchase-requisitions/{pr_id}/downstream", tags=["purchase"])
async def get_pr_downstream(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    if user.role == UserRole.REQUESTER.value:
        raise HTTPException(403, "insufficient_role")
    return await svc.get_pr_downstream(db, user, pr_id)


@router.get(
    "/purchase-requisitions/{pr_id}/employee-fulfillment",
    response_model=PREmployeeFulfillmentOut,
    tags=["purchase"],
)
async def get_pr_employee_fulfillment(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    return await triage_svc.get_employee_fulfillment(db, user, pr_id)


@router.post(
    "/purchase-requisitions/{pr_id}/confirm-receipt",
    response_model=PREmployeeFulfillmentOut,
    tags=["purchase"],
)
async def confirm_pr_receipt(
    pr_id: UUID,
    payload: PRConfirmReceiptIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    return await triage_svc.confirm_pr_receipt(db, user, pr_id, payload)


@router.patch("/purchase-requisitions/{pr_id}", response_model=PROut, tags=["purchase"])
async def update_pr(
    pr_id: UUID,
    payload: PRUpdateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await svc.update_pr(db, user, pr_id, payload)
    return triage_svc.redact_pr_out_for_role(PROut.model_validate(pr), user.role)


@router.post("/purchase-requisitions/{pr_id}/submit", response_model=PROut, tags=["purchase"])
async def submit_pr(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await svc.submit_pr(db, user, pr_id)
    out = await triage_svc.attach_pr_current_approver(db, PROut.model_validate(pr))
    return triage_svc.redact_pr_out_for_role(out, user.role)


@router.post("/purchase-requisitions/{pr_id}/withdraw", response_model=PROut, tags=["purchase"])
async def withdraw_pr(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await triage_svc.withdraw_pr(db, user, pr_id)
    return triage_svc.redact_pr_out_for_role(PROut.model_validate(pr), user.role)


@router.post("/purchase-requisitions/{pr_id}/triage/claim", response_model=PROut, tags=["purchase"])
async def claim_triage_pr(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await triage_svc.claim_triage_pr(db, user, pr_id)
    out = PROut.model_validate(pr)
    out.can_it_triage = (
        out.status == "pending_it_review" and await triage_svc.is_user_in_it_triage_pool(db, user)
    )
    return triage_svc.redact_pr_out_for_role(out, user.role)


@router.post(
    "/purchase-requisitions/{pr_id}/triage/it-review", response_model=PROut, tags=["purchase"]
)
async def it_review_pr(
    pr_id: UUID,
    payload: PRITReviewIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await triage_svc.review_pr_by_it(db, user, pr_id, payload)
    out = await triage_svc.attach_pr_current_approver(db, PROut.model_validate(pr))
    return triage_svc.redact_pr_out_for_role(out, user.role)


@router.post(
    "/purchase-requisitions/{pr_id}/triage/procurement-review",
    response_model=PROut,
    tags=["purchase"],
)
async def procurement_review_pr(
    pr_id: UUID,
    payload: PRProcurementReviewIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_TRIAGE_ROLES))],
):
    pr = await triage_svc.review_pr_by_procurement(db, user, pr_id, payload)
    return await triage_svc.attach_pr_current_approver(db, PROut.model_validate(pr))


@router.get(
    "/purchase-requisitions/{pr_id}/triage/coding-suggestions",
    tags=["purchase"],
)
async def pr_coding_suggestions(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_TRIAGE_ROLES))],
):
    await svc.get_pr(db, user, pr_id)
    return await triage_svc.get_coding_suggestions(db, pr_id)


@router.delete("/purchase-requisitions/{pr_id}", status_code=204, tags=["purchase"])
async def delete_pr(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    await svc.delete_pr(db, user, pr_id)


@router.post("/purchase-requisitions/{pr_id}/decide", response_model=PROut, tags=["purchase"])
async def decide_pr(
    pr_id: UUID,
    payload: PRDecisionIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*APPROVER_ROLES))],
):
    pr = await svc.decide_pr(db, user, pr_id, payload)
    return await triage_svc.attach_pr_current_approver(db, PROut.model_validate(pr))


@router.post("/purchase-requisitions/{pr_id}/cancel", response_model=PROut, tags=["purchase"])
async def cancel_pr(
    pr_id: UUID,
    payload: PRCancelIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    pr = await svc.cancel_pr(db, user, pr_id, payload.reason)
    return triage_svc.redact_pr_out_for_role(PROut.model_validate(pr), user.role)


@router.get(
    "/purchase-requisitions/{pr_id}/conversion-preview",
    response_model=list[PRConversionPreviewGroup],
    tags=["purchase"],
)
async def preview_pr_conversion(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    return await svc.preview_pr_conversion(db, user, pr_id)


@router.post(
    "/purchase-requisitions/{pr_id}/convert-to-po",
    response_model=list[POOut],
    status_code=status.HTTP_201_CREATED,
    tags=["purchase"],
)
async def convert_pr_to_po(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
    payload: PRConvertIn | None = Body(default=None),
):
    pos = await svc.convert_pr_to_po(
        db, user, pr_id, company_id=payload.company_id if payload else None
    )
    return [POOut.model_validate(po) for po in pos]


@router.post(
    "/purchase-requisitions/{pr_id}/convert-to-po/partial",
    response_model=list[POOut],
    status_code=status.HTTP_201_CREATED,
    tags=["purchase"],
)
async def convert_pr_to_po_partial(
    pr_id: UUID,
    payload: PRPartialConvertIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    if payload.items:
        from app.services.purchase import PRConvertSpec

        specs = [
            PRConvertSpec(
                pr_item_id=item.pr_item_id,
                qty=item.qty,
                fulfillment_type=item.fulfillment_type,
                deviation_note=item.deviation_note,
                unit_price=item.unit_price,
                supplier_id=item.supplier_id,
                item_id=item.item_id,
                item_name=item.item_name,
                specification=item.specification,
                uom=item.uom,
            )
            for item in payload.items
        ]
        pos = await svc.convert_pr_to_po_with_specs(
            db, user, pr_id, specs, company_id=payload.company_id
        )
    else:
        pos = await svc.convert_pr_to_po_partial(
            db, user, pr_id, payload.pr_item_ids or [], company_id=payload.company_id
        )
    return [POOut.model_validate(po) for po in pos]


@router.get(
    "/purchase-requisitions/{pr_id}/quote-candidates",
    response_model=list[PRQuoteCandidate],
    tags=["purchase"],
)
async def list_pr_quote_candidates(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    return await svc.list_pr_quote_candidates(db, user, pr_id)


@router.post(
    "/purchase-requisitions/{pr_id}/save-quotes",
    response_model=PRSaveQuotesOut,
    tags=["purchase"],
)
async def save_pr_supplier_quotes(
    pr_id: UUID,
    payload: PRSaveQuotesIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    candidates_before = await svc.list_pr_quote_candidates(db, user, pr_id)
    rows = await svc.save_pr_supplier_quotes(db, user, pr_id, payload.line_nos)
    skipped = sum(
        1
        for c in candidates_before
        if c["already_up_to_date"]
        and (payload.line_nos is None or c["line_no"] in set(payload.line_nos))
    )
    return PRSaveQuotesOut(
        written_count=len(rows) - skipped,
        skipped_unchanged_count=skipped,
    )


@router.get("/purchase-orders", response_model=list[POListOut], tags=["purchase"])
async def list_pos(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    if user.role == UserRole.REQUESTER.value:
        raise HTTPException(403, "insufficient_role")
    items = await svc.list_pos(db, user)
    return [POListOut.model_validate(i) for i in items]


@router.get("/purchase-orders/export/ledger", tags=["purchase"])
async def export_po_ledger(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
    export_format: Annotated[str, Query(alias="format", pattern="^(xlsx|csv)$")] = "xlsx",
    date_from: date | None = None,
    date_to: date | None = None,
    po_status: Annotated[list[str] | None, Query(alias="status")] = None,
    supplier_id: UUID | None = None,
    q: str | None = None,
):
    """Export the cross-entity procurement ledger.

    One row per PO line item, plus companion payment / invoice-line sheets in
    the XLSX variant. ``format=csv`` renders the main ledger table only
    (CSV cannot carry multiple sheets). ``export.max_rows`` caps each sheet
    individually.
    """
    from app.models import POStatus

    if date_from is not None and date_to is not None and date_from > date_to:
        raise HTTPException(400, "export.invalid_date_range")

    if po_status:
        invalid = [s for s in po_status if s not in {m.value for m in POStatus}]
        if invalid:
            raise HTTPException(400, "export.invalid_status")

    max_rows = await system_params.get_int_or(db, "export.max_rows", 5000)
    data = await export_excel.collect_procurement_ledger(
        db,
        actor=user,
        date_from=date_from,
        date_to=date_to,
        statuses=po_status,
        supplier_id=supplier_id,
        keyword=q,
        max_rows=max_rows,
    )

    if export_format == "csv":
        payload = export_excel.ledger_to_csv(data)
        media_type = "text/csv; charset=utf-8"
    else:
        payload = export_excel.ledger_to_xlsx(data)
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

    filename = export_excel.ledger_filename(export_format)
    return Response(
        content=payload,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Length": str(len(payload)),
        },
    )


@router.get("/purchase-orders/{po_id}", response_model=POOut, tags=["purchase"])
async def get_po(
    po_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    if user.role == UserRole.REQUESTER.value:
        raise HTTPException(403, "insufficient_role")
    po = await svc.get_po(db, po_id, actor=user)
    return POOut.model_validate(po)


@router.post("/purchase-orders/{po_id}/close", response_model=POOut, tags=["purchase"])
async def close_po(
    po_id: UUID,
    payload: POCloseIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    po = await svc.close_po(
        db, user, po_id, payload.reason, require_reapproval=payload.require_reapproval
    )
    return POOut.model_validate(po)


@router.delete("/purchase-orders/{po_id}", status_code=204, tags=["purchase"])
async def delete_po(
    po_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin"))],
):
    await svc.delete_po(db, user, po_id)


@router.get("/purchase-orders/{po_id}/delivery-plans", tags=["purchase"])
async def get_po_delivery_plans(
    po_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
):
    """Return delivery plans for a specific PO."""
    from app.services import delivery_plans as dp_svc

    plans = await dp_svc.list_delivery_plans(db, po_id=po_id)
    # Also include contract-linked plans
    from sqlalchemy import select

    from app.models import Contract

    contracts = (
        (await db.execute(select(Contract.id).where(Contract.po_id == po_id))).scalars().all()
    )
    for cid in contracts:
        plans += await dp_svc.list_delivery_plans(db, contract_id=cid)
    plan_outs = [await dp_svc._plan_to_out(db, plan) for plan in plans]
    total_planned = sum(p.planned_qty for p in plans)
    total_actual = sum(p.actual_qty for p in plans)
    completion_pct = round(total_actual / total_planned * 100, 1) if total_planned > 0 else 0
    return {
        "po_plans": plan_outs,
        "contract_plans": [],
        "all_plans": plan_outs,
        "summary": {
            "total_planned": total_planned,
            "total_actual": total_actual,
            "completion_pct": completion_pct,
        },
    }


@router.get("/purchase-orders/{po_id}/export/pdf", tags=["purchase"])
async def export_po_pdf(
    po_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
):
    await svc.get_po(db, po_id, actor=user)
    pdf_bytes = await export_pdf.render_po_pdf(db, po_id)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="PO-{po_id}.pdf"',
            "Content-Length": str(len(pdf_bytes)),
        },
    )


@router.get("/purchase-requisitions/{pr_id}/export/rfq-sheet", tags=["purchase"])
async def export_pr_rfq_sheet(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    await svc.get_pr(db, user, pr_id)
    xlsx_bytes, filename = await export_excel.render_rfq_sheet_xlsx(db, str(pr_id))
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Length": str(len(xlsx_bytes)),
        },
    )


class CollaboratorCandidateOut(BaseModel):
    id: UUID
    display_name: str
    email: str
    role: str
    department_id: UUID | None


@router.get(
    "/purchase-requisitions/{pr_id}/collaborator-candidates",
    response_model=list[CollaboratorCandidateOut],
    tags=["purchase"],
)
async def list_collaborator_candidates(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[CollaboratorCandidateOut]:
    rows = await svc.list_collaborator_candidates(db, user, pr_id)
    return [CollaboratorCandidateOut(**row) for row in rows]


@router.get("/purchase-requisitions/{pr_id}/collaborators", tags=["purchase"])
async def list_collaborators(
    pr_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    await svc.get_pr(db, user, pr_id)
    return await svc.list_collaborators(db, pr_id)


class CollaboratorIn(BaseModel):
    user_id: UUID


@router.post(
    "/purchase-requisitions/{pr_id}/collaborators",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["purchase"],
)
async def add_collaborator(
    pr_id: UUID,
    payload: CollaboratorIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    await svc.add_collaborator(db, user, pr_id, payload.user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/purchase-requisitions/{pr_id}/collaborators/{user_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["purchase"],
)
async def remove_collaborator(
    pr_id: UUID,
    user_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    await svc.remove_collaborator(db, user, pr_id, user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/purchase-orders/{po_id}/items/{po_item_id}/fulfillment-link",
    response_model=FulfillmentLinkOut,
    status_code=status.HTTP_201_CREATED,
    tags=["purchase"],
)
async def create_fulfillment_link(
    po_id: UUID,
    po_item_id: UUID,
    payload: FulfillmentLinkCreateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    po_item = await svc.get_po(db, po_id, user)
    if not any(item.id == po_item_id for item in po_item.items):
        raise HTTPException(404, "po_item.not_found")
    link = await svc.create_fulfillment_link(
        db,
        user,
        po_item_id=po_item_id,
        pr_item_id=payload.pr_item_id,
        fulfillment_type=payload.fulfillment_type,
        qty_contribution=payload.qty_contribution,
        deviation_note=payload.deviation_note,
    )
    return FulfillmentLinkOut.model_validate(link)


@router.patch(
    "/fulfillment-links/{link_id}",
    response_model=FulfillmentLinkOut,
    tags=["purchase"],
)
async def update_fulfillment_link(
    link_id: UUID,
    payload: FulfillmentLinkUpdateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    link = await svc.update_fulfillment_link(
        db,
        user,
        link_id,
        fulfillment_type=payload.fulfillment_type,
        qty_contribution=payload.qty_contribution,
        deviation_note=payload.deviation_note,
    )
    return FulfillmentLinkOut.model_validate(link)


@router.delete(
    "/fulfillment-links/{link_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["purchase"],
)
async def delete_fulfillment_link(
    link_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    await svc.delete_fulfillment_link(db, user, link_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/purchase-orders/{po_id}/supplementary-items",
    response_model=POItemOut,
    status_code=status.HTTP_201_CREATED,
    tags=["purchase"],
)
async def add_supplementary_po_item(
    po_id: UUID,
    payload: SupplementaryPOItemIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    po_item = await svc.add_supplementary_po_item(
        db,
        user,
        po_id=po_id,
        item_name=payload.item_name,
        specification=payload.specification,
        item_id=payload.item_id,
        qty=payload.qty,
        uom=payload.uom,
        unit_price=payload.unit_price,
        supplementary_for_pr_item_id=payload.supplementary_for_pr_item_id,
        deviation_note=payload.deviation_note,
    )
    return POItemOut.model_validate(po_item)


@router.patch(
    "/po-items/{po_item_id}",
    response_model=POItemOut,
    tags=["purchase"],
)
async def update_po_item(
    po_item_id: UUID,
    payload: POItemUpdateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    po_item = await svc.update_po_item(
        db,
        user,
        po_item_id,
        qty=payload.qty,
        unit_price=payload.unit_price,
        item_name=payload.item_name,
        specification=payload.specification,
    )
    return POItemOut.model_validate(po_item)


@router.delete(
    "/po-items/{po_item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["purchase"],
)
async def delete_po_item(
    po_item_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    await svc.delete_po_item(db, user, po_item_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/pr-items/{pr_item_id}/supplementary",
    response_model=POItemOut,
    status_code=status.HTTP_201_CREATED,
    tags=["purchase"],
)
async def add_supplementary_for_pr_item(
    pr_item_id: UUID,
    payload: SupplementaryForPRItemIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    po_item = await svc.add_supplementary_for_pr_item(
        db,
        user,
        pr_item_id=pr_item_id,
        item_name=payload.item_name,
        specification=payload.specification,
        item_id=payload.item_id,
        qty=payload.qty,
        uom=payload.uom,
        unit_price=payload.unit_price,
        supplier_id=payload.supplier_id,
        target_po_id=payload.target_po_id,
        deviation_note=payload.deviation_note,
    )
    return POItemOut.model_validate(po_item)
