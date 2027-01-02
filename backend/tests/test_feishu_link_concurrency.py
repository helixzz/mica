import json
from datetime import date
from unittest.mock import AsyncMock, patch

import anyio
import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.models import (
    FeishuPaymentApproval,
    FeishuPaymentApprovalItem,
    PaymentRecord,
    PaymentSchedule,
    User,
)
from app.services.feishu import payment_approval as svc
from tests.payment_execute_support import ExecutionCase
from tests.test_payment_schedule_concurrency import committed_case as committed_case


async def _wait_for_blocked_query(factory: async_sessionmaker) -> None:
    query = text(
        "SELECT count(*) FROM pg_stat_activity "
        "WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    while True:
        async with factory() as db:
            if await db.scalar(query):
                return
        await anyio.sleep(0.05)


@pytest.mark.parametrize("contract_parent", [True], ids=["contract"])
async def test_two_approvals_linked_to_one_instalment_at_once(
    test_engine: AsyncEngine, committed_case: ExecutionCase
) -> None:
    schedule = committed_case.schedules[1]
    factory = async_sessionmaker(test_engine, expire_on_commit=False, autoflush=False)
    both_fetched = anyio.Event()
    fetched: list[str] = []
    row = [{"id": svc.WIDGET_AMOUNT, "value": 10000, "ext": {"currency": "CNY"}}]

    async def fetch(code: str) -> dict:
        fetched.append(code)
        if len(fetched) == 2:
            both_fetched.set()
        await both_fetched.wait()
        form = json.dumps([{"id": svc.WIDGET_DETAILS, "value": [row]}])
        return {"data": {"status": "PENDING", "serial_number": f"SN-{code}", "form": form}}

    client = AsyncMock()
    client.get_approval_instance.side_effect = fetch
    results: list[object] = []

    async def link(code: str) -> None:
        async with factory() as db:
            try:
                await svc.link_existing_feishu_approval(
                    db, committed_case.user, instance_code=code, schedule_ids=[schedule.id]
                )
                results.append("linked")
            except HTTPException as error:
                results.append(error.detail)

    try:
        with patch.object(svc, "_make_approval_client", AsyncMock(return_value=client)):
            with anyio.fail_after(10):
                async with anyio.create_task_group() as tasks:
                    tasks.start_soon(link, "INST-RACE-A")
                    tasks.start_soon(link, "INST-RACE-B")

        assert sorted(map(str, results)) == ["feishu.schedule_already_in_approval", "linked"]
        async with factory() as db:
            payments = await db.scalars(
                select(PaymentRecord).where(PaymentRecord.schedule_item_id == schedule.id)
            )
            assert len(payments.all()) == 1
    finally:
        async with factory.begin() as db:
            await db.execute(
                delete(FeishuPaymentApproval).where(
                    FeishuPaymentApproval.instance_code.in_(["INST-RACE-A", "INST-RACE-B"])
                )
            )


@pytest.mark.parametrize("contract_parent", [True], ids=["contract"])
async def test_submission_sees_an_approval_committed_while_it_waited(
    test_engine: AsyncEngine, committed_case: ExecutionCase
) -> None:
    """The checks must run after the row lock, not on what was there before waiting."""
    schedule = committed_case.schedules[1]
    factory = async_sessionmaker(test_engine, expire_on_commit=False, autoflush=False)
    client = AsyncMock()
    definition = AsyncMock(selectable_nodes=[], approval_code="CODE")
    outcome: list[object] = []

    async def submit() -> None:
        async with factory() as db:
            try:
                user = await db.get(User, committed_case.user.id)
                user.feishu_user_id = user.feishu_user_id or "u_race"
                await svc.submit_payment_approval(
                    db,
                    user,
                    reason="race",
                    payment_deadline=date(2026, 12, 10),
                    node_approvers={},
                    items=[{"schedule_id": str(schedule.id), "has_invoice": False}],
                )
            except HTTPException as error:
                outcome.append(error.detail)

    try:
        with (
            patch.object(svc, "_make_approval_client", AsyncMock(return_value=client)),
            patch.object(svc, "fetch_parsed_definition", AsyncMock(return_value=definition)),
        ):
            with anyio.fail_after(15):
                async with anyio.create_task_group() as tasks, factory() as first:
                    await first.execute(
                        select(PaymentSchedule.id)
                        .where(PaymentSchedule.id == schedule.id)
                        .with_for_update()
                    )
                    tasks.start_soon(submit)
                    await _wait_for_blocked_query(factory)
                    approval = FeishuPaymentApproval(
                        instance_code="INST-RACE-FIRST",
                        approval_code="CODE",
                        reason="first",
                        feishu_status="PENDING",
                        business_stage="in_review",
                        source="mica",
                    )
                    first.add(approval)
                    await first.flush()
                    first.add(
                        FeishuPaymentApprovalItem(
                            approval_id=approval.id,
                            row_index=0,
                            payment_schedule_id=schedule.id,
                            project_name="First",
                            amount=schedule.planned_amount,
                            currency="CNY",
                            contract_entity="ACME",
                        )
                    )
                    await first.commit()
        assert outcome == ["feishu.schedule_already_in_approval"]
        client.create_approval_instance.assert_not_awaited()
    finally:
        async with factory.begin() as db:
            await db.execute(
                delete(FeishuPaymentApproval).where(
                    FeishuPaymentApproval.instance_code == "INST-RACE-FIRST"
                )
            )
