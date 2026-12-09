"""Unified lightweight entity preview service for hover cards across Mica.

Reuses row-level visibility (`app.core.scoping`, `purchase.get_pr`) and
Cerbos field-level gating (`app.core.cerbos_client`) so hover previews never
leak data the caller cannot already inspect on the detail page.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.cerbos_client import check_field_access
from app.core.scoping import (
    has_full_access,
    is_rfq_hidden,
    visible_po_id_subquery,
)
from app.models import (
    RFQ,
    Contract,
    Invoice,
    InvoiceLine,
    Item,
    POItem,
    PurchaseOrder,
    PurchaseRequisition,
    RFQQuote,
    Shipment,
    Supplier,
    User,
    UserRole,
)

PreviewEntityType = Literal[
    "pr", "po", "contract", "supplier", "invoice", "rfq", "item", "shipment"
]


def _mask_bank_account(value: str | None) -> str | None:
    if not value:
        return None
    clean = value.strip()
    if len(clean) <= 8:
        return clean
    return f"{clean[:4]}****{clean[-4:]}"


async def _preview_pr(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    from app.services.purchase import get_pr

    # Reuse get_pr so department/requester/collaborator/approver scoping matches 1:1.
    pr = await get_pr(db, user, entity_id)
    pr_full = (
        await db.execute(
            select(PurchaseRequisition)
            .where(PurchaseRequisition.id == pr.id)
            .options(
                selectinload(PurchaseRequisition.requester),
                selectinload(PurchaseRequisition.department),
                selectinload(PurchaseRequisition.cost_center),
                selectinload(PurchaseRequisition.company),
                selectinload(PurchaseRequisition.items),
            )
        )
    ).scalar_one()

    est_total = sum(
        (
            (it.amount if it.amount else (it.qty * it.unit_price))
            for it in (pr_full.items or [])
            if it.amount or it.unit_price is not None
        ),
        Decimal("0"),
    )
    return {
        "entity_type": "pr",
        "id": str(pr_full.id),
        "code": pr_full.pr_number,
        "title": pr_full.title,
        "status": pr_full.status,
        "href": f"/purchase-requisitions/{pr_full.id}",
        "currency": pr_full.currency,
        "total_amount": str(est_total) if est_total > 0 else None,
        "requester_name": pr_full.requester.display_name if pr_full.requester else None,
        "department_name": pr_full.department.name_zh if pr_full.department else None,
        "cost_center": (
            f"{pr_full.cost_center.code} · {pr_full.cost_center.label_zh}"
            if pr_full.cost_center
            else None
        ),
        "company_name": (
            (pr_full.company.name_zh or pr_full.company.name_en) if pr_full.company else None
        ),
        "item_count": len(pr_full.items or []),
        "expected_delivery_date": (
            pr_full.expected_delivery_date.isoformat() if pr_full.expected_delivery_date else None
        ),
    }


async def _preview_po(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    stmt = (
        select(PurchaseOrder)
        .where(PurchaseOrder.id == entity_id)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.company),
            selectinload(PurchaseOrder.pr),
            selectinload(PurchaseOrder.items),
        )
    )
    visible_po_ids = await visible_po_id_subquery(db, user)
    if visible_po_ids is not None:
        stmt = stmt.where(PurchaseOrder.id.in_(visible_po_ids))
    po = (await db.execute(stmt)).scalar_one_or_none()
    if po is None:
        raise HTTPException(404, "po.not_found")

    qty_ordered = sum((it.qty for it in (po.items or [])), Decimal("0"))
    linked_contract = (
        await db.execute(select(Contract).where(Contract.po_id == po.id).limit(1))
    ).scalar_one_or_none()

    return {
        "entity_type": "po",
        "id": str(po.id),
        "code": po.po_number,
        "title": (po.pr.title if po.pr else None) or po.pr_title or po.po_number,
        "status": po.status,
        "href": f"/purchase-orders/{po.id}",
        "currency": po.currency,
        "total_amount": str(po.total_amount),
        "amount_paid": str(po.amount_paid),
        "amount_invoiced": str(po.amount_invoiced),
        "qty_received": str(po.qty_received),
        "qty_ordered": str(qty_ordered),
        "supplier_id": str(po.supplier.id) if po.supplier else None,
        "supplier_name": po.supplier.name if po.supplier else None,
        "company_name": (po.company.name_zh or po.company.name_en) if po.company else None,
        "pr_id": str(po.pr.id) if po.pr else None,
        "pr_number": po.pr.pr_number if po.pr else None,
        "contract_id": str(linked_contract.id) if linked_contract else None,
        "contract_number": linked_contract.contract_number if linked_contract else None,
        "expected_delivery_date": (
            po.expected_delivery_date.isoformat() if po.expected_delivery_date else None
        ),
        "delivery_contact_name": po.delivery_contact_name,
    }


async def _preview_contract(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    stmt = (
        select(Contract)
        .where(Contract.id == entity_id)
        .options(
            selectinload(Contract.supplier),
            selectinload(Contract.company),
            selectinload(Contract.po).selectinload(PurchaseOrder.items),
            selectinload(Contract.po).selectinload(PurchaseOrder.pr),
        )
    )
    from app.core.scoping import visible_contract_id_subquery

    visible_contract_ids = await visible_contract_id_subquery(db, user)
    if visible_contract_ids is not None:
        stmt = stmt.where(Contract.id.in_(visible_contract_ids))
    contract = (await db.execute(stmt)).scalar_one_or_none()
    if contract is None:
        raise HTTPException(404, "contract.not_found")

    po = contract.po
    qty_ordered = sum((it.qty for it in (po.items or [])), Decimal("0")) if po else Decimal("0")

    return {
        "entity_type": "contract",
        "id": str(contract.id),
        "code": contract.contract_number,
        "title": contract.title,
        "status": contract.status,
        "href": f"/contracts/{contract.id}",
        "currency": contract.currency,
        "total_amount": str(contract.total_amount),
        "amount_paid": str(po.amount_paid) if po else None,
        "qty_received": str(po.qty_received) if po else None,
        "qty_ordered": str(qty_ordered) if po else None,
        "signed_date": contract.signed_date.isoformat() if contract.signed_date else None,
        "effective_date": contract.effective_date.isoformat() if contract.effective_date else None,
        "expiry_date": contract.expiry_date.isoformat() if contract.expiry_date else None,
        "supplier_id": str(contract.supplier.id) if contract.supplier else None,
        "supplier_name": contract.supplier.name if contract.supplier else None,
        "company_name": (
            (contract.company.name_zh or contract.company.name_en) if contract.company else None
        ),
        "po_id": str(po.id) if po else None,
        "po_number": po.po_number if po else None,
        "pr_id": str(po.pr.id) if (po and po.pr) else None,
        "pr_number": po.pr.pr_number if (po and po.pr) else None,
    }


async def _preview_supplier(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    supplier = (
        await db.execute(
            select(Supplier).where(Supplier.id == entity_id, Supplier.is_deleted.is_(False))
        )
    ).scalar_one_or_none()
    if supplier is None:
        raise HTTPException(404, "supplier.not_found")

    allowed = await check_field_access(
        principal_id=str(user.id),
        principal_role=user.role,
        resource_kind="supplier",
        resource_id=str(supplier.id),
        fields=["payee_bank_account", "tax_number"],
    )
    can_see_bank = has_full_access(user) and "payee_bank_account" in allowed
    can_see_tax = has_full_access(user) and "tax_number" in allowed

    return {
        "entity_type": "supplier",
        "id": str(supplier.id),
        "code": supplier.code,
        "title": supplier.name,
        "status": "active" if supplier.is_enabled else "inactive",
        "href": f"/suppliers/{supplier.id}",
        "contact_name": supplier.contact_name,
        "contact_phone": supplier.contact_phone if can_see_tax else None,
        "tax_number": supplier.tax_number if can_see_tax else None,
        "payee_name": (supplier.payee_name or supplier.name) if can_see_bank else None,
        "payee_bank": supplier.payee_bank if can_see_bank else None,
        "payee_bank_account": (
            _mask_bank_account(supplier.payee_bank_account) if can_see_bank else None
        ),
        "default_invoice_timing": supplier.default_invoice_timing,
    }


async def _preview_invoice(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    if user.role == UserRole.REQUESTER.value:
        raise HTTPException(403, "auth.forbidden")

    stmt = select(Invoice).where(Invoice.id == entity_id).options(selectinload(Invoice.supplier))
    if not has_full_access(user):
        visible_po_ids = await visible_po_id_subquery(db, user)
        if visible_po_ids is not None:
            inv_subq = (
                select(InvoiceLine.invoice_id)
                .join(POItem, POItem.id == InvoiceLine.po_item_id)
                .where(POItem.po_id.in_(visible_po_ids))
            )
            stmt = stmt.where(Invoice.id.in_(inv_subq))

    inv = (await db.execute(stmt)).scalar_one_or_none()
    if inv is None:
        raise HTTPException(404, "invoice.not_found")

    return {
        "entity_type": "invoice",
        "id": str(inv.id),
        "code": inv.invoice_number,
        "secondary_code": inv.internal_number,
        "title": inv.invoice_number,
        "status": inv.status,
        "href": f"/invoices/{inv.id}",
        "currency": inv.currency,
        "total_amount": str(inv.total_amount),
        "tax_amount": str(inv.tax_amount),
        "invoice_date": inv.invoice_date.isoformat() if inv.invoice_date else None,
        "due_date": inv.due_date.isoformat() if inv.due_date else None,
        "supplier_id": str(inv.supplier.id) if inv.supplier else None,
        "supplier_name": inv.supplier.name if inv.supplier else None,
    }


async def _preview_rfq(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    if is_rfq_hidden(user):
        raise HTTPException(403, "auth.forbidden")

    rfq = (await db.execute(select(RFQ).where(RFQ.id == entity_id))).scalar_one_or_none()
    if rfq is None:
        raise HTTPException(404, "rfq.not_found")

    pr = await db.get(PurchaseRequisition, rfq.pr_id) if rfq.pr_id else None
    quote_count = (
        await db.execute(select(func.count(RFQQuote.id)).where(RFQQuote.rfq_id == rfq.id))
    ).scalar_one()

    return {
        "entity_type": "rfq",
        "id": str(rfq.id),
        "code": rfq.rfq_number,
        "title": rfq.title,
        "status": rfq.status,
        "href": f"/rfqs/{rfq.id}",
        "pr_id": str(pr.id) if pr else None,
        "pr_number": pr.pr_number if pr else None,
        "quote_count": int(quote_count or 0),
        "deadline": rfq.deadline.isoformat() if rfq.deadline else None,
    }


async def _preview_item(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    _ = user
    item = (
        await db.execute(
            select(Item)
            .where(Item.id == entity_id, Item.is_deleted.is_(False))
            .options(selectinload(Item.procurement_category))
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(404, "item.not_found")

    latest_po_item = (
        await db.execute(
            select(POItem)
            .where(POItem.item_id == item.id)
            .order_by(POItem.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    cat_name = item.procurement_category.label_zh if item.procurement_category else item.category
    return {
        "entity_type": "item",
        "id": str(item.id),
        "code": item.code,
        "title": item.name,
        "status": "active" if item.is_enabled else "inactive",
        "href": f"/items/{item.id}",
        "specification": item.specification,
        "uom": item.uom,
        "category_name": cat_name,
        "reference_price": (str(latest_po_item.unit_price) if latest_po_item is not None else None),
        "currency": "CNY",
    }


async def _preview_shipment(db: AsyncSession, user: User, entity_id: UUID) -> dict[str, Any]:
    stmt = (
        select(Shipment)
        .where(Shipment.id == entity_id)
        .options(
            selectinload(Shipment.po).selectinload(PurchaseOrder.supplier),
            selectinload(Shipment.contract),
            selectinload(Shipment.items),
        )
    )
    visible_po_ids = await visible_po_id_subquery(db, user)
    if visible_po_ids is not None:
        stmt = stmt.where(Shipment.po_id.in_(visible_po_ids))
    sh = (await db.execute(stmt)).scalar_one_or_none()
    if sh is None:
        raise HTTPException(404, "shipment.not_found")

    qty_shipped = sum((it.qty_shipped for it in (sh.items or [])), Decimal("0"))
    qty_received = sum((it.qty_received for it in (sh.items or [])), Decimal("0"))
    href = f"/contracts/{sh.contract_id}" if sh.contract_id else f"/purchase-orders/{sh.po_id}"
    return {
        "entity_type": "shipment",
        "id": str(sh.id),
        "code": sh.shipment_number,
        "title": f"{sh.shipment_number} (#{sh.batch_no})",
        "status": sh.status,
        "href": href,
        "po_id": str(sh.po_id),
        "po_number": sh.po.po_number if sh.po else None,
        "contract_id": str(sh.contract_id) if sh.contract_id else None,
        "contract_number": sh.contract.contract_number if sh.contract else None,
        "supplier_name": sh.po.supplier.name if (sh.po and sh.po.supplier) else None,
        "carrier": sh.carrier,
        "tracking_number": sh.tracking_number,
        "expected_delivery_date": sh.expected_date.isoformat() if sh.expected_date else None,
        "actual_date": sh.actual_date.isoformat() if sh.actual_date else None,
        "qty_ordered": str(qty_shipped),
        "qty_received": str(qty_received),
        "item_count": len(sh.items or []),
        "shipment_items": [
            {
                "item_name": it.item_name,
                "qty_shipped": str(it.qty_shipped),
                "qty_received": str(it.qty_received),
            }
            for it in (sh.items or [])[:4]
        ],
    }


async def get_entity_preview(
    db: AsyncSession,
    user: User,
    entity_type: PreviewEntityType,
    entity_id: UUID,
) -> dict[str, Any]:
    handlers = {
        "pr": _preview_pr,
        "po": _preview_po,
        "contract": _preview_contract,
        "supplier": _preview_supplier,
        "invoice": _preview_invoice,
        "rfq": _preview_rfq,
        "item": _preview_item,
        "shipment": _preview_shipment,
    }
    return await handlers[entity_type](db, user, entity_id)
