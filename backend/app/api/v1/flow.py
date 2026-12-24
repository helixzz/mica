from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import ANALYTICS_VIEW_ROLES, PROCUREMENT_EXEC_ROLES, RECEIPT_WRITE_ROLES
from app.core.security import CurrentUser, require_roles
from app.db import get_db
from app.models import Contract, PurchaseOrder, Receipt, Shipment, UserRole
from app.schemas import (
    BatchConfirmServiceBillsIn,
    BatchUpdateBillingPeriodIn,
    ConfirmServiceBillIn,
    ContractCreateIn,
    ContractOut,
    ContractStatusIn,
    ContractUpdateIn,
    GenerateRecurringBillsIn,
    InvoiceCreateIn,
    InvoiceListOut,
    InvoiceOut,
    InvoiceUpdateIn,
    MonthlyBillOut,
    PaymentConfirmIn,
    PaymentCreateIn,
    PaymentInvoiceIn,
    PaymentListOut,
    PaymentOut,
    PaymentUpdateIn,
    POAttachIn,
    POProgressOut,
    ReceiptCreateIn,
    ReceiptOut,
    RecurringContractAmendIn,
    RecurringContractRenewIn,
    SerialNumberIn,
    ShipmentAttachIn,
    ShipmentCreateIn,
    ShipmentOut,
    ShipmentUpdate,
    UpdateBillingPeriodIn,
)
from app.services import export_excel, flow, purchase

router = APIRouter()

_PAYMENT_WRITE_ROLES = ("admin", "it_buyer", "procurement_mgr", "finance_auditor")

# Receiving is the requester's act — they are the ones who see the goods — with
# IT specialists (for IT equipment) and procurement able to record it too.
_RECEIPT_WRITE_ROLES = RECEIPT_WRITE_ROLES


def _receipt_to_out(receipt: Receipt) -> ReceiptOut:
    return ReceiptOut(
        id=receipt.id,
        po_id=receipt.po_id,
        po_item_id=receipt.po_item_id,
        shipment_id=receipt.shipment_id,
        qty=receipt.qty,
        received_by_id=receipt.received_by_id,
        received_by_name=receipt.received_by.display_name if receipt.received_by else None,
        received_at=receipt.received_at,
        notes=receipt.notes,
        created_at=receipt.created_at,
    )


def _contract_to_out(c: Contract, linked_pos: list[PurchaseOrder] | None = None) -> ContractOut:
    data = ContractOut.model_validate(c)
    data.po_number = c.po.po_number if c.po else None
    data.po_status = c.po.status if c.po else None
    data.supplier_name = c.supplier.name if c.supplier else None
    # Company stores name_zh / name_en, not a bare `name`.
    data.company_name = c.company.name_zh if c.company else None
    if hasattr(c, "cost_center") and c.cost_center is not None:
        data.cost_center_name = c.cost_center.label_zh
    if hasattr(c, "department") and c.department is not None:
        data.department_name = c.department.name_zh
    if hasattr(c, "owner") and c.owner is not None:
        data.owner_name = c.owner.display_name
    if linked_pos is not None:
        data.linked_pos = [
            {
                "id": str(p.id),
                "po_number": p.po_number,
                "status": p.status,
                "total_amount": str(p.total_amount),
                "currency": p.currency,
            }
            for p in linked_pos
        ]
    return data


@router.post(
    "/contracts", response_model=ContractOut, status_code=status.HTTP_201_CREATED, tags=["flow"]
)
async def create_contract(
    payload: ContractCreateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "procurement_mgr", "it_buyer"))],
):
    if payload.contract_type == "recurring_service":
        from app.services import recurring_spend as rec_svc

        c = await rec_svc.create_recurring_contract(db, user, payload)
        return _contract_to_out(c)

    if payload.po_id is None:
        raise HTTPException(422, "contract.po_id_required")
    c = await flow.create_contract(
        db,
        user,
        payload.po_id,
        payload.title,
        payload.total_amount,
        payload.signed_date,
        payload.effective_date,
        payload.expiry_date,
        payload.notes,
        contract_number=payload.contract_number,
        currency=payload.currency,
    )
    c = await flow.get_contract(db, c.id)
    return _contract_to_out(c)


@router.get("/contracts/suggest-number", tags=["flow"])
async def suggest_contract_number(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    number = await flow.suggest_contract_number(db)
    return {"suggested_number": number}


@router.get("/contracts", response_model=list[ContractOut], tags=["flow"])
async def list_contracts(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    po_id: UUID | None = None,
    contract_type: str | None = None,
):
    from app.core.scoping import has_assigned_recurring_contract

    if user.role == UserRole.REQUESTER.value and not await has_assigned_recurring_contract(
        db, user
    ):
        raise HTTPException(403, "insufficient_role")
    return [
        _contract_to_out(c)
        for c in await flow.list_contracts(db, po_id, actor=user, contract_type=contract_type)
    ]


@router.get("/contracts/{contract_id}", response_model=ContractOut, tags=["flow"])
async def get_contract(
    contract_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.core.scoping import has_assigned_recurring_contract

    if user.role == UserRole.REQUESTER.value and not await has_assigned_recurring_contract(
        db, user
    ):
        raise HTTPException(403, "insufficient_role")
    c = await flow.get_contract(db, contract_id, actor=user)
    linked = await flow.list_linked_pos(db, contract_id)
    return _contract_to_out(c, linked_pos=linked)


@router.patch("/contracts/{contract_id}", response_model=ContractOut, tags=["flow"])
async def update_contract(
    contract_id: UUID,
    payload: ContractUpdateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "procurement_mgr", "it_buyer"))],
):
    updates = payload.model_dump(exclude_unset=True)
    c = await flow.update_contract(db, user, contract_id, updates)
    c = await flow.get_contract(db, c.id)
    return _contract_to_out(c)


@router.patch("/contracts/{contract_id}/status", response_model=ContractOut, tags=["flow"])
async def change_contract_status(
    contract_id: UUID,
    payload: ContractStatusIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "procurement_mgr", "it_buyer"))],
):
    c = await flow.transition_contract_status(db, user, contract_id, payload.status, payload.reason)
    c = await flow.get_contract(db, c.id)
    return _contract_to_out(c)


@router.delete("/contracts/{contract_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["flow"])
async def delete_contract(
    contract_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "procurement_mgr", "it_buyer"))],
) -> Response:
    await flow.delete_contract(db, user, contract_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/contracts/{contract_id}/linked-pos", tags=["flow"])
async def list_linked_pos(
    contract_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.core.scoping import has_assigned_recurring_contract

    if user.role == UserRole.REQUESTER.value and not await has_assigned_recurring_contract(
        db, user
    ):
        raise HTTPException(403, "insufficient_role")
    await flow.get_contract(db, contract_id, actor=user)
    pos = await flow.list_linked_pos(db, contract_id)
    return [
        {
            "id": str(p.id),
            "po_number": p.po_number,
            "status": p.status,
            "total_amount": str(p.total_amount),
            "amount_paid": str(p.amount_paid),
            "currency": p.currency,
        }
        for p in pos
    ]


@router.get("/recurring-bills/my-access", tags=["flow"])
async def get_my_recurring_access(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.services import recurring_spend as rec_svc

    return await rec_svc.get_recurring_access(db, user)


@router.post("/contracts/{contract_id}/generate-bills", tags=["flow"])
async def generate_recurring_bills(
    contract_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
    payload: GenerateRecurringBillsIn | None = None,
):
    from app.schemas import PaymentScheduleItemOut
    from app.services import recurring_spend as rec_svc

    body = payload or GenerateRecurringBillsIn()
    created = await rec_svc.generate_billing_schedules(
        db, user, contract_id, start_date=body.start_date, end_date=body.end_date
    )
    return [PaymentScheduleItemOut.model_validate(s) for s in created]


@router.post("/contracts/{contract_id}/amend-recurring", response_model=ContractOut, tags=["flow"])
async def amend_recurring_contract(
    contract_id: UUID,
    payload: RecurringContractAmendIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    from app.services import recurring_spend as rec_svc

    c = await rec_svc.amend_recurring_contract(db, user, contract_id, payload)
    return _contract_to_out(c)


@router.post(
    "/contracts/{contract_id}/renew",
    response_model=ContractOut,
    status_code=status.HTTP_201_CREATED,
    tags=["flow"],
)
async def renew_recurring_contract(
    contract_id: UUID,
    payload: RecurringContractRenewIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    from app.services import recurring_spend as rec_svc

    c = await rec_svc.renew_recurring_contract(db, user, contract_id, payload)
    return _contract_to_out(c)


@router.get("/recurring-bills", response_model=list[MonthlyBillOut], tags=["flow"])
async def list_recurring_bills(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    billing_period: str | None = None,
    contract_id: UUID | None = None,
):
    from app.services import recurring_spend as rec_svc

    return await rec_svc.list_monthly_bills(
        db, user, billing_period=billing_period, contract_id=contract_id
    )


@router.post(
    "/payment-schedules/{schedule_id}/confirm-service",
    tags=["flow"],
)
async def confirm_service_bill(
    schedule_id: UUID,
    payload: ConfirmServiceBillIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.schemas import PaymentScheduleItemOut
    from app.services import recurring_spend as rec_svc

    sched = await rec_svc.confirm_service_bill(db, user, schedule_id, payload)
    return PaymentScheduleItemOut.model_validate(sched)


@router.post(
    "/payment-schedules/{schedule_id}/unconfirm-service",
    tags=["flow"],
)
async def unconfirm_service_bill(
    schedule_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.schemas import PaymentScheduleItemOut
    from app.services import recurring_spend as rec_svc

    sched = await rec_svc.unconfirm_service_bill(db, user, schedule_id)
    return PaymentScheduleItemOut.model_validate(sched)


@router.post("/recurring-bills/batch-confirm", tags=["flow"])
async def batch_confirm_recurring_bills(
    payload: BatchConfirmServiceBillsIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.schemas import PaymentScheduleItemOut
    from app.services import recurring_spend as rec_svc

    items = await rec_svc.batch_confirm_fixed_bills(db, user, payload)
    return [PaymentScheduleItemOut.model_validate(s) for s in items]


@router.patch("/payment-schedules/{schedule_id}/billing-period", tags=["flow"])
async def update_bill_billing_period(
    schedule_id: UUID,
    payload: UpdateBillingPeriodIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.schemas import PaymentScheduleItemOut
    from app.services import recurring_spend as rec_svc

    sched = await rec_svc.update_bill_billing_period(db, user, schedule_id, payload.billing_period)
    return PaymentScheduleItemOut.model_validate(sched)


@router.post("/recurring-bills/batch-billing-period", tags=["flow"])
async def batch_update_recurring_billing_periods(
    payload: BatchUpdateBillingPeriodIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.schemas import PaymentScheduleItemOut
    from app.services import recurring_spend as rec_svc

    items = await rec_svc.batch_update_billing_periods(
        db,
        user,
        schedule_ids=payload.schedule_ids,
        month_offset=payload.month_offset,
        billing_period=payload.billing_period,
    )
    return [PaymentScheduleItemOut.model_validate(s) for s in items]


@router.delete("/contracts/{contract_id}/documents/{document_id}", status_code=204, tags=["flow"])
async def delete_contract_document(
    contract_id: UUID,
    document_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "procurement_mgr", "it_buyer"))],
):
    from app.services import contracts as contract_svc

    await contract_svc.remove_contract_document(db, contract_id, document_id)


@router.post(
    "/purchase-orders/{po_id}/contracts/{contract_id}",
    status_code=status.HTTP_201_CREATED,
    tags=["flow"],
)
async def link_po_contract(
    po_id: UUID,
    contract_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "procurement_mgr", "it_buyer"))],
):
    await flow.link_po_contract(db, user, po_id, contract_id)
    return {"po_id": str(po_id), "contract_id": str(contract_id), "linked": True}


@router.delete(
    "/purchase-orders/{po_id}/contracts/{contract_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["flow"],
)
async def unlink_po_contract(
    po_id: UUID,
    contract_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "procurement_mgr", "it_buyer"))],
) -> Response:
    await flow.unlink_po_contract(db, user, po_id, contract_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/shipments", response_model=ShipmentOut, status_code=status.HTTP_201_CREATED, tags=["flow"]
)
async def create_shipment(
    payload: ShipmentCreateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles("admin", "it_buyer", "procurement_mgr"))],
):
    s = await flow.create_shipment(
        db,
        user,
        payload.po_id,
        [i.model_dump() for i in payload.items],
        carrier=payload.carrier,
        tracking_number=payload.tracking_number,
        expected_date=payload.expected_date,
        actual_date=payload.actual_date,
        notes=payload.notes,
        contract_id=payload.contract_id,
    )
    return ShipmentOut.model_validate(s)


@router.get("/shipments", response_model=list[ShipmentOut], tags=["flow"])
async def list_shipments(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    po_id: UUID | None = None,
    contract_id: UUID | None = None,
):
    shipments = await flow.list_shipments(db, po_id=po_id, contract_id=contract_id, actor=user)
    po_ids = {s.po_id for s in shipments if s.po_id is not None}
    contract_ids = {s.contract_id for s in shipments if s.contract_id is not None}
    po_map: dict[UUID, str] = {}
    if po_ids:
        from app.models import PurchaseOrder

        po_rows = (
            await db.execute(
                select(PurchaseOrder.id, PurchaseOrder.po_number).where(
                    PurchaseOrder.id.in_(po_ids)
                )
            )
        ).all()
        po_map = {row[0]: row[1] for row in po_rows}
    contract_map: dict[UUID, str] = {}
    if contract_ids:
        c_rows = (
            await db.execute(
                select(Contract.id, Contract.contract_number).where(Contract.id.in_(contract_ids))
            )
        ).all()
        contract_map = {row[0]: row[1] for row in c_rows}
    out: list[ShipmentOut] = []
    for s in shipments:
        data = ShipmentOut.model_validate(s)
        data.po_number = po_map.get(s.po_id)
        data.contract_number = contract_map.get(s.contract_id) if s.contract_id else None
        out.append(data)
    return out


@router.post("/shipments/items/{shipment_item_id}/serials", tags=["flow"])
async def record_serials(
    shipment_item_id: UUID,
    payload: list[SerialNumberIn],
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles(*PROCUREMENT_EXEC_ROLES, UserRole.IT_SPECIALIST.value)),
    ],
):
    entries = await flow.record_serial_numbers(
        db, user, shipment_item_id, [s.model_dump() for s in payload]
    )
    return [{"id": str(e.id), "serial_number": e.serial_number} for e in entries]


@router.patch("/shipments/{shipment_id}", response_model=ShipmentOut, tags=["flow"])
async def update_shipment(
    shipment_id: UUID,
    payload: ShipmentUpdate,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    s = await flow.update_shipment(db, user, shipment_id, payload)
    return ShipmentOut.model_validate(s)


@router.delete("/shipments/{shipment_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["flow"])
async def delete_shipment(
    shipment_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
) -> Response:
    await flow.delete_shipment(db, user, shipment_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/shipments/{shipment_id}/attachments", status_code=201, tags=["flow"])
async def attach_shipment_document(
    shipment_id: UUID,
    payload: ShipmentAttachIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    link = await flow.attach_document_to_shipment(
        db, user, shipment_id, payload.document_id, payload.role
    )
    return {
        "shipment_id": str(link.shipment_id),
        "document_id": str(link.document_id),
        "role": link.role,
    }


@router.get("/shipments/{shipment_id}/attachments", tags=["flow"])
async def list_shipment_attachments(
    shipment_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    sh = await db.get(Shipment, shipment_id)
    if sh is None:
        raise HTTPException(404, "shipment.not_found")
    await purchase.get_po(db, sh.po_id, actor=user)
    return await flow.list_shipment_documents(db, shipment_id)


@router.delete(
    "/shipments/{shipment_id}/attachments/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["flow"],
)
async def remove_shipment_attachment(
    shipment_id: UUID,
    document_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
) -> Response:
    await flow.remove_shipment_document(db, shipment_id, document_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/purchase-orders/{po_id}/attachments", status_code=201, tags=["flow"])
async def attach_po_document(
    po_id: UUID,
    payload: POAttachIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
):
    link = await flow.attach_po_document(db, user, po_id, payload.document_id, payload.role)
    return {
        "po_id": str(link.po_id),
        "document_id": str(link.document_id),
        "role": link.role,
    }


@router.get("/purchase-orders/{po_id}/attachments", tags=["flow"])
async def list_po_attachments(
    po_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    await purchase.get_po(db, po_id, actor=user)
    return await flow.list_po_documents(db, po_id)


@router.delete(
    "/purchase-orders/{po_id}/attachments/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["flow"],
)
async def remove_po_attachment(
    po_id: UUID,
    document_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*PROCUREMENT_EXEC_ROLES))],
) -> Response:
    await flow.remove_po_document(db, po_id, document_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/purchase-orders/{po_id}/receipts",
    response_model=list[ReceiptOut],
    status_code=status.HTTP_201_CREATED,
    tags=["flow"],
)
async def create_receipts(
    po_id: UUID,
    payload: ReceiptCreateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*_RECEIPT_WRITE_ROLES))],
):
    # Visibility first: a requester may only receive against orders derived from
    # their own requisitions.
    await purchase.get_po(db, po_id, actor=user)
    receipts = await flow.create_receipts(
        db,
        user,
        po_id,
        [line.model_dump() for line in payload.items],
        received_at=payload.received_at,
        notes=payload.notes,
    )
    return [_receipt_to_out(receipt) for receipt in receipts]


@router.get("/purchase-orders/{po_id}/receipts", response_model=list[ReceiptOut], tags=["flow"])
async def list_receipts(
    po_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    await purchase.get_po(db, po_id, actor=user)
    return [_receipt_to_out(receipt) for receipt in await flow.list_receipts(db, po_id)]


@router.delete("/receipts/{receipt_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["flow"])
async def delete_receipt(
    receipt_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    # Roles and ownership are checked in the service: the recorder may undo their
    # own entry, procurement roles may undo anyone's.
    await flow.delete_receipt(db, user, receipt_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/payments", response_model=PaymentOut, status_code=status.HTTP_201_CREATED, tags=["flow"]
)
async def create_payment(
    payload: PaymentCreateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles(*_PAYMENT_WRITE_ROLES)),
    ],
):
    p = await flow.create_payment(
        db,
        user,
        payload.po_id,
        payload.amount,
        contract_id=payload.contract_id,
        schedule_item_id=payload.schedule_item_id,
        due_date=payload.due_date,
        payment_date=payload.payment_date,
        payment_method=payload.payment_method,
        transaction_ref=payload.transaction_ref,
        notes=payload.notes,
    )
    return PaymentOut.model_validate(p)


@router.patch("/payments/{payment_id}", response_model=PaymentOut, tags=["flow"])
async def update_payment(
    payment_id: UUID,
    payload: PaymentUpdateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*_PAYMENT_WRITE_ROLES))],
):
    updates = payload.model_dump(exclude_unset=True)
    p = await flow.update_payment(db, user, payment_id, updates)
    return PaymentOut.model_validate(p)


@router.delete("/payments/{payment_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["flow"])
async def delete_payment(
    payment_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*_PAYMENT_WRITE_ROLES))],
) -> Response:
    await flow.delete_payment(db, user, payment_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/payments/{payment_id}/invoice", response_model=PaymentOut, tags=["flow"])
async def attach_payment_invoice(
    payment_id: UUID,
    payload: PaymentInvoiceIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*_PAYMENT_WRITE_ROLES))],
):
    """Attach the invoice a 后票 payment still owes, clearing its deadline."""
    payment = await flow.attach_payment_invoice(db, user, payment_id, payload.invoice_id)
    await db.commit()
    return PaymentOut.model_validate(payment)


@router.post("/payments/{payment_id}/confirm", response_model=PaymentOut, tags=["flow"])
async def confirm_payment(
    payment_id: UUID,
    payload: PaymentConfirmIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*_PAYMENT_WRITE_ROLES))],
):
    p = await flow.confirm_payment(
        db, user, payment_id, payload.payment_date, payload.transaction_ref
    )
    return PaymentOut.model_validate(p)


@router.get("/payments", response_model=list[PaymentListOut], tags=["flow"])
async def list_payments(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
    po_id: UUID | None = None,
    contract_id: UUID | None = None,
):
    payments = await flow.list_payments(db, po_id, actor=user)
    if contract_id is not None:
        from app.models import POContractLink

        linked_po_ids = set(
            (
                await db.execute(
                    select(POContractLink.po_id).where(POContractLink.contract_id == contract_id)
                )
            )
            .scalars()
            .all()
        )
        contract_obj = await db.get(Contract, contract_id)
        if contract_obj and contract_obj.po_id:
            linked_po_ids.add(contract_obj.po_id)
        payments = [p for p in payments if p.contract_id == contract_id or p.po_id in linked_po_ids]
    po_ids = {p.po_id for p in payments if p.po_id is not None}
    po_map: dict[UUID, str] = {}
    if po_ids:
        from app.models import PurchaseOrder

        po_rows = (
            await db.execute(
                select(PurchaseOrder.id, PurchaseOrder.po_number).where(
                    PurchaseOrder.id.in_(po_ids)
                )
            )
        ).all()
        po_map = {row[0]: row[1] for row in po_rows}
    contract_ids = {p.contract_id for p in payments if p.contract_id is not None}
    contract_map: dict[UUID, str] = {}
    if contract_ids:
        rows = (
            await db.execute(
                select(Contract.id, Contract.contract_number).where(Contract.id.in_(contract_ids))
            )
        ).all()
        contract_map = {row[0]: row[1] for row in rows}
    out: list[PaymentListOut] = []
    for p in payments:
        data = PaymentListOut.model_validate(p)
        data.po_number = po_map.get(p.po_id)
        data.contract_number = (
            contract_map.get(p.contract_id) if p.contract_id is not None else None
        )
        out.append(data)
    return out


@router.get("/payments/export/excel", tags=["flow"])
async def export_payments_excel(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
    po_id: UUID | None = None,
    status_filter: str | None = None,
):
    xlsx_bytes = await export_excel.render_payments_xlsx(
        db,
        actor=user,
        po_id=str(po_id) if po_id else None,
        status=status_filter,
    )
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="mica-payments.xlsx"',
            "Content-Length": str(len(xlsx_bytes)),
        },
    )


@router.post("/invoices", status_code=status.HTTP_201_CREATED, tags=["flow"])
async def create_invoice(
    payload: InvoiceCreateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
):
    inv, validations = await flow.create_invoice(
        db,
        user,
        supplier_id=payload.supplier_id,
        invoice_number=payload.invoice_number,
        invoice_date=payload.invoice_date,
        lines_in=[line.model_dump() for line in payload.lines],
        tax_number=payload.tax_number,
        due_date=payload.due_date,
        notes=payload.notes,
        attachment_document_ids=payload.attachment_document_ids,
        contract_id=payload.contract_id,
        currency=payload.currency,
    )
    inv_dict = InvoiceOut.model_validate(inv).model_dump(mode="json")
    inv_dict["attachments"] = [
        {
            "document_id": str(a.document_id),
            "role": a.role,
            "display_order": a.display_order,
            "original_filename": a.document.original_filename,
            "content_type": a.document.content_type,
            "file_size": a.document.file_size,
        }
        for a in inv.attachments
    ]
    return {
        "invoice": inv_dict,
        "validations": [
            {
                **v,
                "invoiced_subtotal": str(v["invoiced_subtotal"]),
                "po_remaining": str(v["po_remaining"]) if v["po_remaining"] is not None else None,
                "overage": str(v["overage"]),
                "po_item_id": str(v["po_item_id"]) if v["po_item_id"] else None,
            }
            for v in validations
        ],
    }


@router.get("/invoices", response_model=list[InvoiceListOut], tags=["flow"])
async def list_invoices(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
    po_id: UUID | None = None,
    contract_id: UUID | None = None,
):
    from app.models import InvoiceLine, POContractLink, POItem, PurchaseOrder, Supplier

    if po_id:
        rows = await flow.list_invoices_for_po(db, po_id)
    elif contract_id:
        from app.models import Invoice

        linked_po_ids = list(
            (
                await db.execute(
                    select(POContractLink.po_id).where(POContractLink.contract_id == contract_id)
                )
            )
            .scalars()
            .all()
        )
        contract_obj = await db.get(Contract, contract_id)
        if contract_obj and contract_obj.po_id and contract_obj.po_id not in linked_po_ids:
            linked_po_ids.append(contract_obj.po_id)
        seen_ids: set[UUID] = set()
        rows = []
        # Include direct contract-linked invoices (PO-free recurring service contracts)
        direct_invs = (
            (
                await db.execute(
                    select(Invoice)
                    .where(Invoice.contract_id == contract_id)
                    .order_by(Invoice.created_at.desc())
                )
            )
            .scalars()
            .all()
        )
        for inv in direct_invs:
            seen_ids.add(inv.id)
            rows.append(inv)
        for pid in linked_po_ids:
            for inv in await flow.list_invoices_for_po(db, pid):
                if inv.id not in seen_ids:
                    seen_ids.add(inv.id)
                    rows.append(inv)
    else:
        rows = await flow.list_invoices(db, actor=user)

    inv_ids = [i.id for i in rows]
    supplier_ids = {i.supplier_id for i in rows if i.supplier_id}
    supplier_map: dict[UUID, str] = {}
    if supplier_ids:
        s_rows = (
            await db.execute(
                select(Supplier.id, Supplier.name).where(Supplier.id.in_(supplier_ids))
            )
        ).all()
        supplier_map = dict(s_rows)

    po_nums_by_inv: dict[UUID, list[str]] = {}
    if inv_ids:
        link_rows = (
            await db.execute(
                select(InvoiceLine.invoice_id, PurchaseOrder.po_number)
                .join(POItem, InvoiceLine.po_item_id == POItem.id)
                .join(PurchaseOrder, POItem.po_id == PurchaseOrder.id)
                .where(InvoiceLine.invoice_id.in_(inv_ids))
            )
        ).all()
        for iid, pnum in link_rows:
            bucket = po_nums_by_inv.setdefault(iid, [])
            if pnum not in bucket:
                bucket.append(pnum)

    result: list[InvoiceListOut] = []
    for i in rows:
        out = InvoiceListOut.model_validate(i)
        out.supplier_name = supplier_map.get(i.supplier_id)
        out.po_numbers = po_nums_by_inv.get(i.id, [])
        result.append(out)
    return result


@router.patch("/invoices/{invoice_id}", tags=["flow"])
async def update_invoice(
    invoice_id: UUID,
    payload: InvoiceUpdateIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None, Depends(require_roles("admin", "procurement_mgr", "it_buyer", "finance_auditor"))
    ],
):
    """Fix an identifying field — usually the invoice date — after recording."""
    inv = await flow.update_invoice(
        db, user, invoice_id, payload.model_dump(exclude_unset=True, exclude_none=True)
    )
    return {"id": str(inv.id), "invoice_date": inv.invoice_date.isoformat()}


@router.get("/invoices/{invoice_id}", tags=["flow"])
async def get_invoice(
    invoice_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*ANALYTICS_VIEW_ROLES))],
):
    from sqlalchemy import select
    from sqlalchemy.orm import selectinload

    from app.models import Invoice, InvoiceDocument

    inv = (
        await db.execute(
            select(Invoice)
            .where(Invoice.id == invoice_id)
            .options(
                selectinload(Invoice.lines),
                selectinload(Invoice.supplier),
                selectinload(Invoice.attachments).selectinload(InvoiceDocument.document),
            )
        )
    ).scalar_one_or_none()
    if inv is None:
        from fastapi import HTTPException

        raise HTTPException(404, "invoice.not_found")
    inv_dict = InvoiceOut.model_validate(inv).model_dump(mode="json")
    inv_dict["supplier_name"] = inv.supplier.name if inv.supplier else None
    inv_dict["attachments"] = [
        {
            "document_id": str(a.document_id),
            "role": a.role,
            "display_order": a.display_order,
            "original_filename": a.document.original_filename,
            "content_type": a.document.content_type,
            "file_size": a.document.file_size,
        }
        for a in inv.attachments
    ]

    # Linked POs (via matched invoice lines) and linked payment records for cross-document context.
    from app.models import PaymentRecord, POItem, PurchaseOrder

    po_item_ids = {ln.po_item_id for ln in inv.lines if ln.po_item_id}
    linked_pos: list[dict] = []
    if po_item_ids:
        po_rows = (
            (
                await db.execute(
                    select(PurchaseOrder)
                    .join(POItem, POItem.po_id == PurchaseOrder.id)
                    .where(POItem.id.in_(po_item_ids))
                )
            )
            .scalars()
            .all()
        )
        seen_po: set[UUID] = set()
        for po in po_rows:
            if po.id in seen_po:
                continue
            seen_po.add(po.id)
            linked_pos.append(
                {
                    "id": str(po.id),
                    "po_number": po.po_number,
                    "status": po.status,
                    "total_amount": str(po.total_amount),
                    "currency": po.currency,
                }
            )
    inv_dict["linked_pos"] = linked_pos

    pay_rows = (
        (
            await db.execute(
                select(PaymentRecord)
                .where(PaymentRecord.invoice_id == inv.id)
                .order_by(PaymentRecord.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    inv_dict["linked_payments"] = [
        {
            "id": str(p.id),
            "payment_number": p.payment_number,
            "po_id": str(p.po_id) if p.po_id else None,
            "contract_id": str(p.contract_id) if p.contract_id else None,
            "amount": str(p.amount),
            "currency": p.currency,
            "status": p.status,
            "payment_date": p.payment_date.isoformat() if p.payment_date else None,
            "due_date": p.due_date.isoformat() if p.due_date else None,
        }
        for p in pay_rows
    ]
    return inv_dict


class InvoiceAttachmentIn(BaseModel):
    document_id: UUID
    role: str = "invoice"


@router.post("/invoices/{invoice_id}/attachments", status_code=201, tags=["flow"])
async def add_invoice_attachment(
    invoice_id: UUID,
    payload: InvoiceAttachmentIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None, Depends(require_roles("admin", "procurement_mgr", "it_buyer", "finance_auditor"))
    ],
):
    link = await flow.add_invoice_attachment(
        db, user, invoice_id, payload.document_id, role=payload.role
    )
    return {
        "invoice_id": str(link.invoice_id),
        "document_id": str(link.document_id),
        "role": link.role,
        "display_order": link.display_order,
    }


@router.put("/invoices/{invoice_id}/attachments/{document_id}", tags=["flow"])
async def replace_invoice_attachment(
    invoice_id: UUID,
    document_id: UUID,
    payload: InvoiceAttachmentIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None, Depends(require_roles("admin", "procurement_mgr", "it_buyer", "finance_auditor"))
    ],
):
    link = await flow.replace_invoice_attachment(
        db, user, invoice_id, document_id, payload.document_id
    )
    return {
        "invoice_id": str(link.invoice_id),
        "document_id": str(link.document_id),
        "role": link.role,
        "display_order": link.display_order,
    }


@router.delete(
    "/invoices/{invoice_id}/attachments/{document_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["flow"],
)
async def delete_invoice_attachment(
    invoice_id: UUID,
    document_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None, Depends(require_roles("admin", "procurement_mgr", "it_buyer", "finance_auditor"))
    ],
):
    await flow.delete_invoice_attachment(db, user, invoice_id, document_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/invoices/{invoice_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    tags=["flow"],
)
async def delete_invoice(
    invoice_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
):
    await flow.delete_invoice(db, user, invoice_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


class InvoiceLineMatchIn(BaseModel):
    po_item_id: UUID | None = None


@router.get("/invoices/{invoice_id}/available-po-items", tags=["flow"])
async def get_available_po_items_for_invoice(
    invoice_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[None, Depends(require_roles(*ANALYTICS_VIEW_ROLES))],
):
    from app.models import Invoice, POItem, PurchaseOrder

    inv = await db.get(Invoice, invoice_id)
    if inv is None:
        raise HTTPException(status_code=404, detail="invoice.not_found")
    rows = (
        await db.execute(
            select(POItem, PurchaseOrder.po_number)
            .join(PurchaseOrder, PurchaseOrder.id == POItem.po_id)
            .where(PurchaseOrder.supplier_id == inv.supplier_id)
        )
    ).all()
    return [
        {
            "id": str(r[0].id),
            "po_id": str(r[0].po_id),
            "po_number": r[1],
            "item_name": r[0].item_name,
            "qty": str(r[0].qty),
            "unit_price": str(r[0].unit_price),
        }
        for r in rows
    ]


@router.patch(
    "/invoices/{invoice_id}/lines/{line_id}/match",
    status_code=status.HTTP_200_OK,
    tags=["flow"],
)
async def match_invoice_line(
    invoice_id: UUID,
    line_id: UUID,
    payload: InvoiceLineMatchIn,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    _role: Annotated[
        None,
        Depends(require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")),
    ],
):
    result = await flow.match_invoice_line(db, user, invoice_id, line_id, payload.po_item_id)
    return {
        "line_id": str(result.id),
        "po_item_id": str(result.po_item_id) if result.po_item_id else None,
    }


@router.get("/purchase-orders/{po_id}/progress", response_model=POProgressOut, tags=["flow"])
async def get_po_progress(
    po_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    data = await flow.po_progress(db, po_id)
    return POProgressOut.model_validate(data)
