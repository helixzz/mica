"""An order and its contracts number their instalments independently."""

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token
from app.models import Contract, PaymentSchedule
from tests.payment_execute_support import ExecutionCase, seed_execution_case


def _headers(case: ExecutionCase) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(str(case.user.id))}"}


async def _second_contract(db: AsyncSession, case: ExecutionCase) -> PaymentSchedule:
    contract = Contract(
        contract_number=f"CT2-{uuid4().hex[:8]}",
        po_id=case.po.id,
        supplier_id=case.po.supplier_id,
        title="ACME support",
        total_amount=Decimal("500"),
        status="active",
    )
    db.add(contract)
    await db.flush()
    row = PaymentSchedule(
        contract_id=contract.id, installment_no=2, label="Support", planned_amount=Decimal("500")
    )
    db.add(row)
    await db.flush()
    return row


async def test_order_endpoint_refuses_a_number_two_contracts_share(
    db_session: AsyncSession, client: AsyncClient
) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)
    other = await _second_contract(db_session, case)
    url = f"/api/v1/purchase-orders/{case.po.id}/payment-schedule/2"

    responses = [
        await client.put(url, headers=_headers(case), json={"label": "Changed"}),
        await client.post(f"{url}/execute", headers=_headers(case), json={}),
        await client.delete(url, headers=_headers(case)),
    ]

    assert [(r.status_code, r.json()["code"]) for r in responses] == [
        (409, "schedule_item.ambiguous_number")
    ] * 3
    rows = (
        await db_session.scalars(
            select(PaymentSchedule)
            .where(PaymentSchedule.id.in_([case.schedules[1].id, other.id]))
            .order_by(PaymentSchedule.label)
        )
    ).all()
    assert [(row.label, row.status) for row in rows] == [
        ("Installment 2", "planned"),
        ("Support", "planned"),
    ]


async def test_order_number_shared_with_a_contract_still_means_the_order_row(
    db_session: AsyncSession, client: AsyncClient
) -> None:
    case = await seed_execution_case(db_session, contract_parent=False)
    contract_row = await _second_contract(db_session, case)

    response = await client.put(
        f"{case.route}/2", headers=_headers(case), json={"label": "Order part"}
    )

    assert response.status_code == 200, response.text
    assert response.json()["id"] == str(case.schedules[1].id)
    await db_session.refresh(contract_row)
    assert contract_row.label == "Support"


@pytest.mark.parametrize("contract_parent", [True, False], ids=["contract", "direct-po"])
async def test_null_clears_optional_fields_and_omission_keeps_them(
    db_session: AsyncSession, client: AsyncClient, contract_parent: bool
) -> None:
    case = await seed_execution_case(db_session, contract_parent)
    row = case.schedules[1]
    row.trigger_description = "on delivery"
    row.notes = "keep"
    await db_session.flush()

    response = await client.put(
        f"{case.route}/2",
        headers=_headers(case),
        json={"planned_date": None, "trigger_description": None, "label": None},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["planned_date"], body["trigger_description"]) == (None, None)
    assert (body["label"], body["notes"]) == ("Installment 2", "keep")

    response = await client.put(
        f"{case.route}/3", headers=_headers(case), json={"planned_amount": "9999.99"}
    )
    assert response.json()["planned_date"] == date(2026, 9, 1).isoformat()
