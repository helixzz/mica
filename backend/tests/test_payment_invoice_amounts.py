"""What the payment dialogs send is what the books keep, to the cent."""

from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token
from app.models import Document, Invoice, InvoiceLine, POItem
from tests.payment_execute_support import seed_execution_case


@pytest.mark.parametrize(
    ("qty", "unit_price", "subtotal", "tax"),
    [
        # Divisions that never end, as unitPriceFor() in the frontend writes them.
        ("3", "33.333333333333", "100.00", "13.00"),
        ("0.3", "333.333333333333", "100.00", "0.00"),
        ("7", "1428571.43", "10000000.01", "1300000.00"),
        ("999999.9999", "0.088495580009", "88495.58", "11504.43"),
    ],
)
async def test_invoice_keeps_the_entered_amounts_and_quantity(
    db_session: AsyncSession,
    client: AsyncClient,
    qty: str,
    unit_price: str,
    subtotal: str,
    tax: str,
) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)
    item = POItem(
        po_id=case.po.id,
        line_no=1,
        item_name="ACME server",
        qty=Decimal("10"),
        uom="EA",
        unit_price=Decimal("1000"),
        amount=Decimal("10000"),
    )
    document = Document(
        storage_key=f"invoices/{uuid4().hex}",
        original_filename="invoice.pdf",
        content_type="application/pdf",
        file_size=1,
        content_hash=uuid4().hex,
        doc_category="invoice",
        uploaded_by_id=case.user.id,
    )
    db_session.add_all([item, document])
    await db_session.flush()
    headers = {"Authorization": f"Bearer {create_access_token(str(case.user.id))}"}

    response = await client.post(
        "/api/v1/invoices",
        headers=headers,
        json={
            "supplier_id": str(case.po.supplier_id),
            "contract_id": str(case.contract.id),
            "currency": "CNY",
            "invoice_number": "INV-77",
            "invoice_date": "2026-04-03",
            "attachment_document_ids": [str(document.id)],
            "lines": [
                {
                    "line_type": "product",
                    "po_item_id": str(item.id),
                    "item_name": "ACME server",
                    "qty": qty,
                    "unit_price": unit_price,
                    "tax_amount": tax,
                }
            ],
        },
    )

    assert response.status_code == 201, response.text
    invoice_id = UUID(response.json()["invoice"]["id"])
    stored = (
        await db_session.execute(
            select(Invoice.subtotal, Invoice.tax_amount, Invoice.total_amount).where(
                Invoice.id == invoice_id
            )
        )
    ).one()
    assert tuple(stored) == (Decimal(subtotal), Decimal(tax), Decimal(subtotal) + Decimal(tax))
    line = (
        await db_session.execute(
            select(InvoiceLine.qty, InvoiceLine.subtotal).where(
                InvoiceLine.invoice_id == invoice_id
            )
        )
    ).one()
    assert tuple(line) == (Decimal(qty), Decimal(subtotal))
    await db_session.refresh(item)
    assert item.qty_invoiced == Decimal(qty)

    # Linked to the contract and, through the line, to its order: still one invoice.
    for parent in (f"contract_id={case.contract.id}", f"po_id={case.po.id}"):
        listed = await client.get(f"/api/v1/invoices?{parent}", headers=headers)
        assert [row["id"] for row in listed.json()] == [str(invoice_id)]
