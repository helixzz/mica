import json
from unittest.mock import AsyncMock, patch

import anyio
import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.models import FeishuPaymentApproval, PaymentRecord
from app.services.feishu import payment_approval as svc
from tests.payment_execute_support import ExecutionCase
from tests.test_payment_schedule_concurrency import committed_case as committed_case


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
