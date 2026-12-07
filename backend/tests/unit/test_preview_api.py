from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models import (
    RFQ,
    Company,
    Contract,
    CostCenter,
    Invoice,
    Item,
    POItem,
    PRItem,
    ProcurementCategory,
    PurchaseOrder,
    PurchaseRequisition,
    Shipment,
    ShipmentItem,
    Supplier,
    User,
    new_uuid,
)
from app.services.preview import get_entity_preview


@pytest.mark.asyncio
async def test_preview_returns_rich_summaries_and_enforces_scoping(seeded_db_session):
    db = seeded_db_session
    admin = (await db.execute(select(User).where(User.username == "admin"))).scalar_one()
    req_user = User(
        id=new_uuid(),
        username=f"req_{str(new_uuid())[:6]}",
        email=f"req_{str(new_uuid())[:6]}@example.com",
        display_name="Test Requester",
        password_hash="!",
        role="requester",
        company_id=admin.company_id,
        department_id=admin.department_id,
    )
    db.add(req_user)
    await db.flush()

    company = Company(
        id=new_uuid(),
        code=f"ACME-{str(new_uuid())[:4]}",
        name_zh="示例科技有限公司",
        name_en="Acme Tech Co.",
    )
    cc = CostCenter(
        id=new_uuid(),
        code=f"CC-TEST-{str(new_uuid())[:4]}",
        label_zh="研发测试",
        label_en="R&D Test",
        sort_order=99,
    )
    supplier = Supplier(
        id=new_uuid(),
        code=f"SUP-{str(new_uuid())[:6]}",
        name="示例供应商",
        contact_name="张三",
        contact_phone="13800138000",
        tax_number="91310000123456789X",
        payee_name="示例供应商有限公司",
        payee_bank="招商银行",
        payee_bank_account="1219888877776666",
        default_invoice_timing="postpaid",
    )
    cat = ProcurementCategory(
        id=new_uuid(),
        code=f"CAT-{str(new_uuid())[:4]}",
        label_zh="网络硬件",
        label_en="Network Hardware",
        sort_order=1,
    )
    item = Item(
        id=new_uuid(),
        code=f"SKU-{str(new_uuid())[:6]}",
        name="400G 光模块",
        specification="OSFP DR4",
        uom="pcs",
        category_id=cat.id,
    )
    db.add_all([company, cc, supplier, cat, item])
    await db.flush()

    pr = PurchaseRequisition(
        id=new_uuid(),
        pr_number=f"PR-2026-{str(new_uuid())[:4]}",
        title="机房网络扩容",
        requester_id=admin.id,
        department_id=admin.department_id,
        company_id=company.id,
        cost_center_id=cc.id,
        currency="CNY",
    )
    db.add(pr)
    await db.flush()
    db.add(
        PRItem(
            id=new_uuid(),
            pr_id=pr.id,
            line_no=1,
            item_id=item.id,
            item_name="400G 光模块",
            qty=Decimal("50"),
            uom="pcs",
            unit_price=Decimal("4800"),
            amount=Decimal("240000"),
        )
    )
    await db.flush()

    po = PurchaseOrder(
        id=new_uuid(),
        po_number=f"PO-2026-{str(new_uuid())[:4]}",
        pr_id=pr.id,
        supplier_id=supplier.id,
        created_by_id=admin.id,
        company_id=company.id,
        currency="CNY",
        total_amount=Decimal("240000"),
        amount_paid=Decimal("120000"),
    )
    db.add(po)
    await db.flush()
    po_item = POItem(
        id=new_uuid(),
        po_id=po.id,
        line_no=1,
        item_id=item.id,
        item_name="400G 光模块",
        qty=Decimal("50"),
        uom="pcs",
        unit_price=Decimal("4800"),
        amount=Decimal("240000"),
    )
    db.add(po_item)
    await db.flush()

    shipment = Shipment(
        id=new_uuid(),
        shipment_number=f"SH-2026-{str(new_uuid())[:4]}",
        po_id=po.id,
        batch_no=1,
        status="in_transit",
        carrier="顺丰速运",
        tracking_number="SF1234567890",
    )
    db.add(shipment)
    await db.flush()
    db.add(
        ShipmentItem(
            id=new_uuid(),
            shipment_id=shipment.id,
            po_item_id=po_item.id,
            line_no=1,
            item_name="400G 光模块",
            qty_shipped=Decimal("20"),
            qty_received=Decimal("10"),
            unit_price=Decimal("4800"),
        )
    )
    await db.flush()

    contract = Contract(
        id=new_uuid(),
        contract_number=f"ACME-{str(new_uuid())[:6]}",
        po_id=po.id,
        supplier_id=supplier.id,
        company_id=company.id,
        title="网络设备采购合同",
        currency="CNY",
        total_amount=Decimal("240000"),
        signed_date=date(2026, 11, 10),
    )
    inv = Invoice(
        id=new_uuid(),
        internal_number=f"INV-INT-{str(new_uuid())[:4]}",
        invoice_number=f"263100{str(new_uuid())[:6]}",
        supplier_id=supplier.id,
        invoice_date=date(2026, 11, 15),
        subtotal=Decimal("200000"),
        tax_amount=Decimal("26000"),
        total_amount=Decimal("226000"),
        currency="CNY",
    )
    rfq = RFQ(
        id=new_uuid(),
        rfq_number=f"RFQ-2026-{str(new_uuid())[:4]}",
        pr_id=pr.id,
        title="光模块询价",
        created_by_id=admin.id,
        company_id=company.id,
    )
    db.add_all([contract, inv, rfq])
    await db.flush()

    # Admin can preview every entity type.
    pr_p = await get_entity_preview(db, admin, "pr", pr.id)
    assert pr_p["code"] == pr.pr_number
    assert pr_p["href"] == f"/purchase-requisitions/{pr.id}"
    assert Decimal(pr_p["total_amount"]) == Decimal("240000")
    assert pr_p["item_count"] == 1

    po_p = await get_entity_preview(db, admin, "po", po.id)
    assert po_p["code"] == po.po_number
    assert po_p["contract_number"] == contract.contract_number
    assert Decimal(po_p["amount_paid"]) == Decimal("120000")

    c_p = await get_entity_preview(db, admin, "contract", contract.id)
    assert c_p["code"] == contract.contract_number
    assert c_p["po_number"] == po.po_number
    assert c_p["signed_date"] == "2026-11-10"

    sup_p = await get_entity_preview(db, admin, "supplier", supplier.id)
    assert sup_p["payee_bank_account"] == "1219****6666"

    inv_p = await get_entity_preview(db, admin, "invoice", inv.id)
    assert inv_p["code"] == inv.invoice_number

    rfq_p = await get_entity_preview(db, admin, "rfq", rfq.id)
    assert rfq_p["code"] == rfq.rfq_number
    assert rfq_p["pr_number"] == pr.pr_number

    item_p = await get_entity_preview(db, admin, "item", item.id)
    assert item_p["code"] == item.code
    assert item_p["specification"] == "OSFP DR4"
    assert item_p["category_name"] == "网络硬件"
    assert Decimal(item_p["reference_price"]) == Decimal("4800")

    sh_p = await get_entity_preview(db, admin, "shipment", shipment.id)
    assert sh_p["code"] == shipment.shipment_number
    assert sh_p["carrier"] == "顺丰速运"
    assert sh_p["tracking_number"] == "SF1234567890"
    assert len(sh_p["shipment_items"]) == 1

    with pytest.raises(HTTPException) as exc_sh:
        await get_entity_preview(db, req_user, "shipment", shipment.id)
    assert exc_sh.value.status_code in (403, 404)

    # Requester cannot preview other users' PO/Contract/RFQ/Invoice.
    with pytest.raises(HTTPException) as exc_po:
        await get_entity_preview(db, req_user, "po", po.id)
    assert exc_po.value.status_code in (403, 404)

    with pytest.raises(HTTPException) as exc_rfq:
        await get_entity_preview(db, req_user, "rfq", rfq.id)
    assert exc_rfq.value.status_code == 403

    with pytest.raises(HTTPException) as exc_inv:
        await get_entity_preview(db, req_user, "invoice", inv.id)
    assert exc_inv.value.status_code == 403

    # Requester also cannot see supplier bank account or tax number.
    sup_req = await get_entity_preview(db, req_user, "supplier", supplier.id)
    assert sup_req["title"] == "示例供应商"
    assert sup_req["payee_bank_account"] is None
