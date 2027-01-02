"""While a Feishu payment approval runs, nobody else may pay or change the instalment."""

from datetime import UTC, date, datetime
from decimal import Decimal
from unittest.mock import AsyncMock
from uuid import uuid4

import anyio
import pytest
from fastapi import HTTPException
from httpx import AsyncClient
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.security import create_access_token
from app.models import (
    AuditLog,
    FeishuPaymentApproval,
    FeishuPaymentApprovalItem,
    FeishuPaymentStage,
    PaymentRecord,
    PaymentSchedule,
    PurchaseOrder,
)
from app.services import flow as flow_svc
from app.services import payment_schedule as svc
from app.services.feishu import payment_approval as feishu_svc
from tests.payment_execute_support import ExecutionCase, seed_execution_case
from tests.test_payment_schedule_concurrency import committed_case as committed_case

CLOSED = {
    FeishuPaymentStage.COMPLETED,
    FeishuPaymentStage.REJECTED,
    FeishuPaymentStage.CANCELED,
}
RUNNING = [stage for stage in FeishuPaymentStage if stage not in CLOSED]


async def _start_approval(
    db: AsyncSession,
    case: ExecutionCase,
    schedule: PaymentSchedule,
    stage: FeishuPaymentStage = FeishuPaymentStage.PAYING,
) -> tuple[FeishuPaymentApproval, PaymentRecord]:
    """The rows submit_payment_approval() leaves behind."""
    code = f"inst-{uuid4().hex[:12]}"
    approval = FeishuPaymentApproval(
        instance_code=code, approval_code="TEST", business_stage=stage.value
    )
    payment = PaymentRecord(
        payment_number=f"PAY-FS-{uuid4().hex[:8]}",
        po_id=case.po.id,
        contract_id=case.contract.id if case.contract else None,
        installment_no=schedule.installment_no,
        amount=schedule.planned_amount,
        transaction_ref=code,
        status="pending",
        schedule_item_id=schedule.id,
    )
    db.add_all([approval, payment])
    await db.flush()
    db.add(
        FeishuPaymentApprovalItem(
            approval_id=approval.id,
            payment_schedule_id=schedule.id,
            payment_record_id=payment.id,
            project_name="ACME racks",
            amount=schedule.planned_amount,
            currency="CNY",
        )
    )
    await db.flush()
    return approval, payment


def _headers(case: ExecutionCase) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(str(case.user.id))}"}


@pytest.mark.parametrize("contract_parent", [True, False], ids=["contract", "direct-po"])
@pytest.mark.parametrize("stage", RUNNING)
async def test_execute_is_refused_in_every_running_stage(
    db_session: AsyncSession,
    client: AsyncClient,
    contract_parent: bool,
    stage: FeishuPaymentStage,
) -> None:
    case = await seed_execution_case(db_session, contract_parent)
    await _start_approval(db_session, case, case.schedules[1], stage)

    response = await client.post(f"{case.route}/2/execute", headers=_headers(case), json={})

    assert (response.status_code, response.json()["code"]) == (
        409,
        "schedule_item.approval_in_progress",
    )
    assert response.json()["detail"] != "schedule_item.approval_in_progress"
    await db_session.refresh(case.po)
    assert case.po.amount_paid == Decimal("10000")


@pytest.mark.parametrize("stage", [FeishuPaymentStage.REJECTED, FeishuPaymentStage.CANCELED])
async def test_execute_works_again_after_the_approval_ended(
    db_session: AsyncSession, client: AsyncClient, stage: FeishuPaymentStage
) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)
    _, payment = await _start_approval(db_session, case, case.schedules[1], stage)
    payment.status = "cancelled"
    await db_session.flush()

    response = await client.post(f"{case.route}/2/execute", headers=_headers(case), json={})

    assert response.status_code == 200, response.text


async def test_partly_paid_instalment_without_approval_can_be_paid(
    db_session: AsyncSession, client: AsyncClient
) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)
    case.schedules[0].status = "partially_paid"
    await db_session.flush()

    response = await client.post(
        f"{case.route}/1/execute", headers=_headers(case), json={"amount": "1"}
    )

    assert response.status_code == 200, response.text


async def test_running_approval_blocks_edit_delete_and_a_new_plan(
    db_session: AsyncSession, client: AsyncClient
) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)
    await _start_approval(db_session, case, case.schedules[1])
    new_plan = {"items": [{"installment_no": 1, "label": "All", "planned_amount": "20000"}]}

    responses = [
        await client.put(f"{case.route}/2", headers=_headers(case), json={"planned_amount": "1"}),
        await client.delete(f"{case.route}/2", headers=_headers(case)),
        await client.post(case.route, headers=_headers(case), json=new_plan),
    ]

    assert [(r.status_code, r.json()["code"]) for r in responses] == [
        (409, "schedule_item.approval_in_progress")
    ] * 3
    labels = await db_session.scalars(
        select(PaymentSchedule.label)
        .where(PaymentSchedule.contract_id == case.contract.id)
        .order_by(PaymentSchedule.installment_no)
    )
    assert labels.all() == ["Installment 1", "Installment 2", "Installment 3"]


async def test_running_approval_blocks_every_other_way_to_pay(
    db_session: AsyncSession, client: AsyncClient
) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)
    _, pending = await _start_approval(db_session, case, case.schedules[1])
    create = {
        "po_id": str(case.po.id),
        "contract_id": str(case.contract.id),
        "schedule_item_id": str(case.schedules[1].id),
        "amount": "10000",
    }

    responses = [
        await client.post("/api/v1/payments", headers=_headers(case), json=create),
        await client.post(
            "/api/v1/payments",
            headers=_headers(case),
            json={**create, "payment_date": "2026-09-02"},
        ),
        await client.post(
            f"/api/v1/payments/{pending.id}/confirm", headers=_headers(case), json={}
        ),
        await client.patch(
            f"/api/v1/payments/{case.history.id}",
            headers=_headers(case),
            json={"schedule_item_id": str(case.schedules[1].id)},
        ),
    ]

    assert [(r.status_code, r.json()["code"]) for r in responses] == [
        (409, "schedule_item.approval_in_progress")
    ] * 4


async def test_create_payment_refuses_an_instalment_that_is_already_paid(
    db_session: AsyncSession, client: AsyncClient
) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)

    response = await client.post(
        "/api/v1/payments",
        headers=_headers(case),
        json={
            "po_id": str(case.po.id),
            "contract_id": str(case.contract.id),
            "schedule_item_id": str(case.schedules[0].id),
            "amount": "10000",
            "payment_date": "2026-09-02",
        },
    )

    assert (response.status_code, response.json()["code"]) == (409, "schedule_item.already_paid")


async def test_feishu_sync_still_records_its_own_payment(db_session: AsyncSession) -> None:
    case = await seed_execution_case(db_session, contract_parent=True)
    approval, payment = await _start_approval(db_session, case, case.schedules[1])
    paid_ms = str(int(datetime(2026, 9, 3, 4, tzinfo=UTC).timestamp() * 1000))
    client = AsyncMock()
    client.get_approval_instance.return_value = {
        "data": {
            "status": "PENDING",
            "serial_number": "202609030001",
            "task_list": [
                {
                    "node_id": "pay",
                    "node_name": "办理付款并上传回单",
                    "status": "APPROVED",
                    "start_time": paid_ms,
                    "end_time": paid_ms,
                }
            ],
            "timeline": [],
        }
    }

    await feishu_svc.sync_feishu_approval_instance(
        db_session, approval.instance_code, client=client
    )

    schedule = case.schedules[1]
    for row in (payment, schedule, case.po, approval):
        await db_session.refresh(row)
    assert approval.business_stage == FeishuPaymentStage.PAID_PENDING_INVOICE.value
    assert (payment.status, payment.payment_date) == ("confirmed", date(2026, 9, 3))
    assert (schedule.status, schedule.payment_record_id) == ("paid", payment.id)
    assert case.po.amount_paid == Decimal("20000")


@pytest.mark.parametrize("contract_parent", [True], ids=["contract"])
@pytest.mark.parametrize("action", ["execute", "create"])
async def test_payment_waiting_for_a_submission_sees_its_approval(
    test_engine: AsyncEngine, committed_case: ExecutionCase, action: str
) -> None:
    """Submitting locks the instalment and commits the approval; a payment that was
    already waiting for that lock must not go through on what it knew before."""
    case = committed_case
    factory = async_sessionmaker(test_engine, expire_on_commit=False, autoflush=False)
    results: list[str] = []
    approval_id = None
    try:
        async with factory() as submitting, factory() as paying, factory() as observer:
            # Both sessions have already loaded the unpaid instalment.
            await paying.get(PaymentSchedule, case.schedules[1].id)
            locked = await svc.lock_schedule_item(submitting, case.schedules[1].id)
            submitting_pid = await submitting.scalar(text("SELECT pg_backend_pid()"))
            paying_pid = await paying.scalar(text("SELECT pg_backend_pid()"))

            async def pay() -> None:
                try:
                    if action == "execute":
                        await svc.execute_schedule_item(
                            paying, 2, "bank_transfer", None, None, None, po_id=case.po.id
                        )
                        await paying.commit()
                    else:
                        await flow_svc.create_payment(
                            paying,
                            case.user,
                            case.po.id,
                            Decimal("10000"),
                            contract_id=case.contract.id,
                            schedule_item_id=case.schedules[1].id,
                            payment_date=date(2026, 9, 2),
                        )
                    results.append("paid")
                except HTTPException as error:
                    await paying.rollback()
                    results.append(str(error.detail))

            with anyio.fail_after(10):
                async with anyio.create_task_group() as tasks:
                    tasks.start_soon(pay)
                    while not await observer.scalar(
                        text("SELECT :blocker = ANY(pg_blocking_pids(:waiter))"),
                        {"blocker": submitting_pid, "waiter": paying_pid},
                    ):
                        assert not results, "the payment did not wait for the submission"
                    approval, _ = await _start_approval(submitting, case, locked)
                    approval_id = approval.id
                    await submitting.commit()

            assert results == ["schedule_item.approval_in_progress"]
            assert await observer.scalar(
                select(PurchaseOrder.amount_paid).where(PurchaseOrder.id == case.po.id)
            ) == Decimal("10000")
    finally:
        async with factory.begin() as db:
            if approval_id is not None:
                await db.execute(
                    delete(FeishuPaymentApproval).where(FeishuPaymentApproval.id == approval_id)
                )
            await db.execute(delete(AuditLog).where(AuditLog.actor_id == case.user.id))


@pytest.mark.parametrize("contract_parent", [True], ids=["contract"])
async def test_two_confirmations_add_the_amount_once(
    test_engine: AsyncEngine, committed_case: ExecutionCase
) -> None:
    case = committed_case
    factory = async_sessionmaker(test_engine, expire_on_commit=False, autoflush=False)
    async with factory.begin() as db:
        payment = PaymentRecord(
            payment_number=f"PAY-MANUAL-{uuid4().hex[:8]}",
            po_id=case.po.id,
            contract_id=case.contract.id,
            installment_no=2,
            amount=Decimal("10000"),
            status="pending",
            schedule_item_id=case.schedules[1].id,
        )
        db.add(payment)
    try:
        async with factory() as first, factory() as second, factory() as observer:
            cached = [await session.get(PaymentRecord, payment.id) for session in (first, second)]
            assert [record.status for record in cached] == ["pending", "pending"]
            # The second request read the payment while it was still pending.
            for session in (first, second):
                await flow_svc.confirm_payment(session, case.user, payment.id)
            assert await observer.scalar(
                select(PurchaseOrder.amount_paid).where(PurchaseOrder.id == case.po.id)
            ) == Decimal("20000")
    finally:
        async with factory.begin() as db:
            await db.execute(delete(AuditLog).where(AuditLog.actor_id == case.user.id))
