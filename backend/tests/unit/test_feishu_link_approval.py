"""Linking an existing Feishu approval: what is compared, refused and recorded."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime
from decimal import Decimal
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models import (
    ContractType,
    CostCenter,
    FeishuPaymentApproval,
    PaymentRecord,
    PaymentSchedule,
    PaymentStatus,
    ScheduleItemStatus,
    User,
    new_uuid,
)
from app.services.feishu import payment_approval as svc

from .test_export_ledger_api import _auth_headers, _client
from .test_feishu_payment_approval import _seed_contract_schedule_graph, _seed_feishu_params


def _row(amount, currency="CNY", **fields):
    row = [
        {"id": svc.WIDGET_AMOUNT, "value": amount, "ext": {"currency": currency}},
        {"id": svc.WIDGET_HAS_INVOICE, "value": fields.get("invoice", "不包含，付款后再补充")},
    ]
    if fields.get("payee"):
        row.append({"id": svc.WIDGET_PAYEE, "value": fields["payee"]})
    return row


def _instance(*rows, paid=False, serial="202605200001"):
    tasks = (
        [
            {
                "node_id": "pay",
                "node_name": "办理付款并上传回单",
                "status": "APPROVED",
                "start_time": "5000",
                "end_time": "1779000000000",
            }
        ]
        if paid
        else []
    )
    return {
        "code": 0,
        "data": {
            "approval_code": "TEST-APPROVAL-CODE-001",
            "serial_number": serial,
            "status": "PENDING",
            "form": json.dumps([{"id": svc.WIDGET_DETAILS, "value": list(rows)}]),
            "task_list": tasks,
            "timeline": [],
        },
    }


class _Linker:
    def __init__(self, db, buyer, graph):
        self.db, self.buyer = db, buyer
        self.company, _, self.po, self.contract, self.schedule, _ = graph
        self.client = AsyncMock()

    async def add_schedule(self, amount, installment_no=2):
        schedule = PaymentSchedule(
            id=new_uuid(),
            contract_id=self.contract.id,
            installment_no=installment_no,
            label=f"Instalment {installment_no}",
            planned_amount=Decimal(amount),
            planned_date=date(2026, 12, 20),
            status=ScheduleItemStatus.PLANNED.value,
        )
        self.db.add(schedule)
        await self.db.flush()
        return schedule

    async def link(self, instance, *schedules, code="INST-LINK-001", **kwargs):
        self.client.get_approval_instance.return_value = instance
        with patch.object(svc, "FeishuClient", return_value=self.client):
            return await svc.link_existing_feishu_approval(
                self.db,
                self.buyer,
                instance_code=code,
                schedule_ids=[s.id for s in (schedules or (self.schedule,))],
                **kwargs,
            )

    async def check(self, instance, *schedules):
        self.client.get_approval_instance.return_value = instance
        with patch.object(svc, "FeishuClient", return_value=self.client):
            return await svc.check_feishu_approval_link(
                self.db,
                instance_code="INST-LINK-001",
                schedule_ids=[s.id for s in (schedules or (self.schedule,))],
            )

    async def refused(self, *args, **kwargs):
        with pytest.raises(HTTPException) as exc:
            await self.link(*args, **kwargs)
        # Nothing may be left behind by a refusal.
        linked = (await self.db.execute(select(FeishuPaymentApproval))).scalars().all()
        return exc.value.status_code, exc.value.detail, len(linked)

    async def payments(self, approval):
        ids = [i.payment_record_id for i in approval.items]
        rows = (
            (await self.db.execute(select(PaymentRecord).where(PaymentRecord.id.in_(ids))))
            .scalars()
            .all()
        )
        by_schedule = {p.schedule_item_id: p for p in rows}
        return [by_schedule[i.payment_schedule_id] for i in approval.items]


@pytest.fixture
async def linker(seeded_db_session):
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)
    buyer = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    return _Linker(db, buyer, await _seed_contract_schedule_graph(db, buyer=buyer))


async def test_matching_approval_links_without_confirmation(linker):
    check = await linker.check(_instance(_row(300000)))
    assert check["needs_confirmation"] is False

    approval = await linker.link(_instance(_row(300000)))

    assert approval.items[0].amount == Decimal("300000")


async def test_other_currency_is_refused_even_when_confirmed(linker):
    assert await linker.refused(
        _instance(_row(300000, currency="USD")), confirm_differences=True
    ) == (409, "feishu.link_currency_mismatch", 0)


async def test_approval_linked_to_other_instalments_is_refused(linker):
    other = await linker.add_schedule("300000")
    await linker.link(_instance(_row(300000)))

    assert await linker.refused(_instance(_row(300000)), other) == (
        409,
        "feishu.instance_already_linked",
        1,
    )
    # The same approval reached through another spelling of its code.
    assert await linker.refused(_instance(_row(300000)), other, code="inst-link-001") == (
        409,
        "feishu.instance_already_linked",
        1,
    )


async def test_instalment_paid_through_an_approval_is_refused(linker):
    paid = _instance(_row(300000), paid=True)
    paid["data"]["status"] = "APPROVED"
    await linker.link(paid)

    assert await linker.refused(
        _instance(_row(300000), serial="202605200002"), code="INST-LINK-002"
    ) == (409, "feishu.schedule_already_paid_by_approval", 1)


async def test_instalment_with_another_open_payment_is_refused(linker):
    linker.db.add(
        PaymentRecord(
            id=new_uuid(),
            payment_number="PAY-MANUAL-1",
            po_id=linker.po.id,
            amount=Decimal("300000"),
            currency="CNY",
            status=PaymentStatus.PENDING.value,
            schedule_item_id=linker.schedule.id,
        )
    )
    await linker.db.flush()

    assert await linker.refused(_instance(_row(300000))) == (
        409,
        "feishu.schedule_already_has_payment",
        0,
    )


@pytest.mark.parametrize("rows", [[], [_row("")], [_row("n/a")]])
async def test_approval_without_a_readable_amount_is_refused(linker, rows):
    assert await linker.refused(_instance(*rows), confirm_differences=True) == (
        422,
        "feishu.link_amount_unreadable",
        0,
    )


async def test_other_amount_needs_confirmation_and_records_what_was_approved(linker):
    instance = _instance(_row(120000), paid=True)
    check = await linker.check(instance)
    assert check["needs_confirmation"] is True
    assert check["amount_differs"] is True
    assert check["approval_totals"] == {"CNY": "120000"}
    assert check["schedule_totals"] == {"CNY": "300000"}
    assert check["recorded_totals"] == {"CNY": "120000"}

    assert await linker.refused(instance) == (409, "feishu.link_confirmation_required", 0)

    approval = await linker.link(instance, confirm_differences=True)
    (payment,) = await linker.payments(approval)
    assert payment.amount == approval.items[0].amount == Decimal("120000")
    await linker.db.refresh(linker.po)
    assert linker.po.amount_paid == Decimal("120000")


async def test_one_row_may_cover_several_instalments(linker):
    second = await linker.add_schedule("200000")
    instance = _instance(_row(500000))
    assert (await linker.check(instance, linker.schedule, second))["needs_confirmation"] is False

    approval = await linker.link(instance, linker.schedule, second)

    assert [i.amount for i in approval.items] == [Decimal("300000"), Decimal("200000")]
    assert sum(p.amount for p in await linker.payments(approval)) == Decimal("500000")


async def test_rows_are_paired_by_amount_not_by_position(linker):
    second = await linker.add_schedule("200000")

    approval = await linker.link(
        _instance(_row(200000, invoice="包含"), _row(300000)), linker.schedule, second
    )

    assert [(i.amount, i.has_invoice) for i in approval.items] == [
        (Decimal("300000"), False),
        (Decimal("200000"), True),
    ]
    assert [p.invoice_timing for p in await linker.payments(approval)] == ["postpaid", "prepaid"]


async def test_merged_approval_warns_about_the_part_that_stays_unlinked(linker):
    check = await linker.check(_instance(_row(300000), _row(50000)))

    assert check["amount_differs"] is True
    assert check["approval_totals"] == {"CNY": "350000"}
    assert check["recorded_totals"] == {"CNY": "300000"}


async def test_other_payee_needs_confirmation(linker):
    check = await linker.check(_instance(_row(300000, payee="ACME Other Ltd")))
    assert (check["payee_differs"], check["needs_confirmation"]) == (True, True)
    assert check["approval_payees"] == ["ACME Other Ltd"]
    assert check["amount_differs"] is False

    # Spacing and full-width brackets are not a difference.
    same = await linker.check(_instance(_row(300000, payee="融核(上海) 科技有限公司")))
    assert same["needs_confirmation"] is False


async def test_recurring_bill_is_never_linked_to_another_amount(linker):
    """ADR 0007: a recurring bill is paid at its confirmed amount or not at all."""
    cost_center = (await linker.db.execute(select(CostCenter).limit(1))).scalar_one()
    for field, value in {
        "contract_type": ContractType.RECURRING_SERVICE.value,
        "po_id": None,
        "company_id": linker.company.id,
        "cost_center_id": cost_center.id,
        "department_id": linker.buyer.department_id,
        "owner_id": linker.buyer.id,
        "service_category": "idc",
        "billing_mode": "fixed",
        "billing_cycle": "monthly",
    }.items():
        setattr(linker.contract, field, value)
    linker.schedule.confirmed_amount = Decimal("300000")
    linker.schedule.service_confirmed_at = datetime.now(UTC)
    await linker.db.flush()

    assert await linker.refused(_instance(_row(310000)), confirm_differences=True) == (
        409,
        "schedule_item.amount_locked_to_confirmed",
        0,
    )
    # Its own row in a merged approval is fine; the rest needs a confirmation.
    approval = await linker.link(_instance(_row(50000), _row(300000)), confirm_differences=True)
    assert approval.items[0].amount == Decimal("300000")


async def test_link_endpoints_compare_first_and_take_the_confirmation(linker):
    linker.client.get_approval_instance.return_value = _instance(_row(120000))
    body = {"instance_code": "INST-LINK-001", "schedule_ids": [str(linker.schedule.id)]}
    url = "/api/v1/feishu/payment-approvals/link"

    with patch.object(svc, "FeishuClient", return_value=linker.client):
        async with _client(linker.db) as client:
            client.headers.update(_auth_headers(linker.buyer))
            check = await client.post(f"{url}/check", json=body)
            refused = await client.post(url, json=body)
            linked = await client.post(url, json=body | {"confirm_differences": True})

    assert check.status_code == 200
    assert check.json()["approval_totals"] == {"CNY": "120000"}
    assert (refused.status_code, refused.json()["code"]) == (
        409,
        "feishu.link_confirmation_required",
    )
    assert refused.json()["detail"] != refused.json()["code"]
    assert linked.status_code == 200
    assert Decimal(linked.json()["items"][0]["amount"]) == Decimal("120000")
