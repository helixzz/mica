from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.db import new_uuid
from app.models import (
    Contract,
    ContractStatus,
    FeishuPaymentApproval,
    FeishuPaymentApprovalItem,
    Invoice,
    InvoiceStatus,
    PaymentRecord,
    PaymentSchedule,
    PaymentStatus,
    POContractLink,
    POStatus,
    PurchaseOrder,
    ScheduleItemStatus,
    Supplier,
)
from app.services.system_params import system_params


@dataclass(frozen=True)
class _Parent:
    kind: str
    id: UUID
    number: str
    currency: str
    total_amount: Decimal
    po_id_for_payment: UUID | None
    supplier_id: UUID | None = None
    contract_type: str = "po_linked"
    contract_obj: Contract | None = None


async def _resolve_parent(
    db: AsyncSession,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
) -> _Parent:
    if (contract_id is None) == (po_id is None):
        raise HTTPException(400, "payment_schedule.parent_required")

    if contract_id is not None:
        contract = (
            await db.execute(
                select(Contract)
                .where(Contract.id == contract_id)
                .options(selectinload(Contract.schedules))
            )
        ).scalar_one_or_none()
        if contract is None:
            raise HTTPException(404, "contract.not_found")
        return _Parent(
            kind="contract",
            id=contract.id,
            number=contract.contract_number,
            currency=contract.currency,
            total_amount=contract.total_amount,
            po_id_for_payment=contract.po_id,
            supplier_id=contract.supplier_id,
            contract_type=contract.contract_type,
            contract_obj=contract,
        )

    assert po_id is not None
    po = (
        await db.execute(
            select(PurchaseOrder)
            .where(PurchaseOrder.id == po_id)
            .options(selectinload(PurchaseOrder.payment_schedules))
        )
    ).scalar_one_or_none()
    if po is None:
        raise HTTPException(404, "po.not_found")
    return _Parent(
        kind="po",
        id=po.id,
        number=po.po_number,
        currency=po.currency,
        total_amount=po.total_amount,
        po_id_for_payment=po.id,
        supplier_id=po.supplier_id,
        contract_type="po_linked",
    )


def _parent_filter(parent: _Parent):
    if parent.kind == "contract":
        return PaymentSchedule.contract_id == parent.id
    return PaymentSchedule.po_id == parent.id


async def _list_schedules_for_summary(db: AsyncSession, parent: _Parent) -> list[PaymentSchedule]:
    """Return every PaymentSchedule that belongs to the parent.

    For PO parents this is the union of (a) schedules attached directly to
    the PO and (b) schedules attached to any contract linked to that PO,
    either via ``Contract.po_id`` (legacy single-PO) or ``po_contract_links``
    (M:N introduced in v0.9.15). Without this union the PO detail page
    misses every payment installment that lives on its contracts.
    """
    if parent.kind == "contract":
        result = await db.execute(
            select(PaymentSchedule)
            .where(PaymentSchedule.contract_id == parent.id)
            .order_by(PaymentSchedule.installment_no)
        )
        return list(result.scalars().all())

    linked_contract_ids = set(
        (await db.execute(select(Contract.id).where(Contract.po_id == parent.id))).scalars().all()
    )
    linked_contract_ids.update(
        (
            await db.execute(
                select(POContractLink.contract_id).where(POContractLink.po_id == parent.id)
            )
        )
        .scalars()
        .all()
    )

    conditions = [PaymentSchedule.po_id == parent.id]
    if linked_contract_ids:
        conditions.append(PaymentSchedule.contract_id.in_(linked_contract_ids))

    from sqlalchemy import or_ as _or

    result = await db.execute(
        select(PaymentSchedule).where(_or(*conditions)).order_by(PaymentSchedule.installment_no)
    )
    return list(result.scalars().all())


async def _find_schedule_item(
    db: AsyncSession, parent: _Parent, installment_no: int
) -> PaymentSchedule | None:
    """Locate one installment within the parent's full schedule union.

    Mirrors ``_list_schedules_for_summary`` so PO-scoped writes (update /
    delete / execute) reach installments that live on a linked contract.
    Without this, v0.9.18's read-side union created a UI affordance the
    write-side endpoints couldn't honor (404 schedule_item.not_found).
    """
    items = await _list_schedules_for_summary(db, parent)

    # The union contains the parent's own instalments AND those of its contracts, and
    # the two number themselves independently — a PO and its contract can both have a
    # #3. Matching on number alone returned whichever came first, so acting on the PO's
    # #3 could hit the contract's paid #3 instead ("already been paid" on a planned row).
    matches = [item for item in items if item.installment_no == installment_no]
    own = [
        item
        for item in matches
        if (item.po_id == parent.id if parent.kind == "po" else item.contract_id == parent.id)
    ]
    # The parent's own number is well defined. Two of its contracts sharing a number is
    # not: refuse, rather than change or pay whichever row the query returned first.
    candidates = own or matches
    if len(candidates) > 1:
        raise HTTPException(409, "schedule_item.ambiguous_number")
    return candidates[0] if candidates else None


async def lock_schedule_item(db: AsyncSession, schedule_id: UUID) -> PaymentSchedule:
    """Lock one instalment and re-read it, so later checks see what others committed."""
    item = (
        await db.execute(
            select(PaymentSchedule)
            .where(PaymentSchedule.id == schedule_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if item is None:
        raise HTTPException(404, "schedule_item.not_found")
    return item


async def assert_no_active_approval(db: AsyncSession, schedule_ids: Collection[UUID]) -> None:
    """Refuse while a Feishu payment approval is running for any of these instalments.

    Call it with the rows locked: submitting an approval locks them too, so whichever
    request comes second sees the first. Payments are deliberately not counted, because
    a partly paid instalment may still be paid. The Feishu flow confirms the payment it
    created itself and does not pass through here.
    """
    from app.services.feishu.payment_approval import ACTIVE_STAGES

    if not schedule_ids:
        return
    active = (
        await db.execute(
            select(FeishuPaymentApprovalItem.id)
            .join(FeishuPaymentApproval)
            .where(
                FeishuPaymentApprovalItem.payment_schedule_id.in_(schedule_ids),
                FeishuPaymentApproval.business_stage.in_(list(ACTIVE_STAGES)),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if active is not None:
        raise HTTPException(409, "schedule_item.approval_in_progress")


async def get_contract_with_schedules(db: AsyncSession, contract_id: UUID) -> Contract:
    result = await db.execute(
        select(Contract).where(Contract.id == contract_id).options(selectinload(Contract.schedules))
    )
    contract = result.scalar_one_or_none()
    if contract is None:
        raise HTTPException(404, "contract.not_found")
    return contract


async def list_schedule(
    db: AsyncSession,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
) -> list[PaymentSchedule]:
    parent = await _resolve_parent(db, contract_id=contract_id, po_id=po_id)
    result = await db.execute(
        select(PaymentSchedule)
        .where(_parent_filter(parent))
        .order_by(PaymentSchedule.installment_no)
    )
    return list(result.scalars().all())


async def build_summary_for(
    db: AsyncSession,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
) -> dict:
    from app.models import ContractType

    parent = await _resolve_parent(db, contract_id=contract_id, po_id=po_id)
    items = await _list_schedules_for_summary(db, parent)
    planned_total = sum(
        (s.confirmed_amount if s.confirmed_amount is not None else s.planned_amount for s in items),
        Decimal("0"),
    )
    paid_total = sum(
        (
            s.actual_amount or Decimal("0")
            for s in items
            if s.status in (ScheduleItemStatus.PAID.value, ScheduleItemStatus.PARTIALLY_PAID.value)
        ),
        Decimal("0"),
    )
    is_recurring = parent.contract_type == ContractType.RECURRING_SERVICE.value
    return {
        "contract_total": parent.total_amount,
        "planned_total": planned_total,
        "paid_total": paid_total,
        "remaining": planned_total - paid_total,
        "total_mismatch": False if is_recurring else (planned_total != parent.total_amount),
        "items": items,
    }


async def replace_schedule(
    db: AsyncSession,
    items: list[dict],
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
) -> list[PaymentSchedule]:
    from app.models import ContractType

    parent = await _resolve_parent(db, contract_id=contract_id, po_id=po_id)
    if parent.contract_type == ContractType.RECURRING_SERVICE.value:
        raise HTTPException(409, "contract.recurring_replace_forbidden")

    # Dropping a row under approval would leave its approval without an instalment, and
    # the same money payable again through the new plan.
    planned_ids = (
        await db.scalars(
            select(PaymentSchedule.id)
            .where(
                _parent_filter(parent),
                PaymentSchedule.status == ScheduleItemStatus.PLANNED.value,
            )
            .with_for_update()
        )
    ).all()
    await assert_no_active_approval(db, planned_ids)
    await db.execute(delete(PaymentSchedule).where(PaymentSchedule.id.in_(planned_ids)))

    max_remaining_installment = (
        await db.execute(
            select(func.max(PaymentSchedule.installment_no)).where(_parent_filter(parent))
        )
    ).scalar_one() or 0

    created: list[PaymentSchedule] = []
    for installment_no, item_data in enumerate(items, start=max_remaining_installment + 1):
        raw_date = item_data.get("planned_date")
        if isinstance(raw_date, str):
            raw_date = date.fromisoformat(raw_date)

        schedule = PaymentSchedule(
            id=new_uuid(),
            contract_id=parent.id if parent.kind == "contract" else None,
            po_id=parent.id if parent.kind == "po" else None,
            installment_no=installment_no,
            label=item_data["label"],
            planned_amount=Decimal(str(item_data["planned_amount"])),
            planned_date=raw_date,
            trigger_type=item_data.get("trigger_type", "fixed_date"),
            trigger_description=item_data.get("trigger_description"),
            notes=item_data.get("notes"),
        )
        db.add(schedule)
        created.append(schedule)

    await db.flush()
    return created


_CLEARABLE_FIELDS = frozenset({"planned_date", "trigger_description", "notes"})


async def update_schedule_item(
    db: AsyncSession,
    installment_no: int,
    updates: dict,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
) -> PaymentSchedule:
    parent = await _resolve_parent(db, contract_id=contract_id, po_id=po_id)
    item = await _find_schedule_item(db, parent, installment_no)
    if item is None:
        raise HTTPException(404, "schedule_item.not_found")
    item = await lock_schedule_item(db, item.id)
    await assert_no_active_approval(db, [item.id])

    for field, value in updates.items():
        # Null clears an optional field. For the others it keeps meaning "unchanged".
        if value is None and field not in _CLEARABLE_FIELDS:
            continue
        if hasattr(item, field):
            setattr(item, field, value)

    await db.flush()
    return item


async def delete_schedule_item(
    db: AsyncSession,
    installment_no: int,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
) -> None:
    from app.services import recurring_spend as rec_svc

    parent = await _resolve_parent(db, contract_id=contract_id, po_id=po_id)
    item = await _find_schedule_item(db, parent, installment_no)
    if item is None:
        raise HTTPException(404, "schedule_item.not_found")
    item = await lock_schedule_item(db, item.id)
    if item.status in (ScheduleItemStatus.PAID.value, ScheduleItemStatus.PARTIALLY_PAID.value):
        raise HTTPException(409, "schedule_item.cannot_delete_paid")
    if item.service_confirmed_at is not None or item.active_approval_instance_id is not None:
        raise HTTPException(409, "schedule_item.cannot_delete_confirmed")
    await assert_no_active_approval(db, [item.id])
    if await rec_svc._has_active_payment_or_feishu(db, item.id):
        raise HTTPException(409, "schedule_item.payment_in_progress")
    await db.delete(item)
    await db.flush()


async def execute_schedule_item(
    db: AsyncSession,
    installment_no: int,
    payment_method: str,
    transaction_ref: str | None,
    invoice_id: UUID | None,
    amount_override: Decimal | None,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
    invoice_timing: str | None = None,
) -> PaymentSchedule:
    from app.services import recurring_spend as rec_svc

    parent = await _resolve_parent(db, contract_id=contract_id, po_id=po_id)

    item = await _find_schedule_item(db, parent, installment_no)
    if item is None:
        raise HTTPException(404, "schedule_item.not_found")
    # Match delete_payment's schedule -> parent lock order; refresh paid state after lock waits.
    item = await lock_schedule_item(db, item.id)
    if item.status == ScheduleItemStatus.PAID.value:
        raise HTTPException(409, "schedule_item.already_paid")
    await assert_no_active_approval(db, [item.id])

    # Enforce recurring service confirmation, exception approval & amount lock
    rec_svc.assert_schedule_payable(
        item,
        parent.contract_obj,
        requested_amount=amount_override,
    )

    po: PurchaseOrder | None = None
    supplier_id: UUID | None = parent.supplier_id
    if parent.po_id_for_payment is not None:
        # Serialize numbering and amount_paid updates across this PO's schedule executions.
        po = (
            await db.execute(
                select(PurchaseOrder)
                .where(PurchaseOrder.id == parent.po_id_for_payment)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one()
        supplier_id = po.supplier_id
    else:
        # PO-free recurring contract: serialize numbering across this Contract row
        locked_contract = (
            await db.execute(
                select(Contract)
                .where(Contract.id == parent.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one()
        supplier_id = locked_contract.supplier_id

    if amount_override is not None:
        pay_amount = amount_override
    elif item.confirmed_amount is not None:
        pay_amount = item.confirmed_amount
    else:
        pay_amount = item.planned_amount

    # 先票 / 后票: the supplier's habit by default, overridable per execution.
    supplier_timing = (
        (
            await db.execute(
                select(Supplier.default_invoice_timing).where(Supplier.id == supplier_id)
            )
        ).scalar_one_or_none()
        if supplier_id is not None
        else None
    ) or "postpaid"
    resolved_timing = invoice_timing or supplier_timing
    if resolved_timing == "prepaid" and invoice_id is None:
        # Chosen deliberately over the supplier default, so insisting is fair.
        raise HTTPException(409, "payment.invoice_required")
    invoice_due_date = None
    if resolved_timing == "postpaid":
        grace_days = await system_params.get_int_or(db, "payment.invoice_grace_days", 30)
        invoice_due_date = date.today() + timedelta(days=grace_days)

    safe_num = (parent.number or "PAY").strip()[:55] or "PAY"
    prefix = f"PAY-{safe_num}-"
    existing_numbers = await db.scalars(
        select(PaymentRecord.payment_number).where(
            PaymentRecord.payment_number.startswith(prefix, autoescape=True)
        )
    )
    suffixes = (number[len(prefix) :] for number in existing_numbers)
    next_number = (
        max(
            (int(suffix) for suffix in suffixes if suffix.isascii() and suffix.isdecimal()),
            default=0,
        )
        + 1
    )

    payment = PaymentRecord(
        id=new_uuid(),
        payment_number=f"{prefix}{next_number:03d}",
        po_id=parent.po_id_for_payment,
        contract_id=item.contract_id,
        installment_no=installment_no,
        amount=pay_amount,
        currency=parent.currency,
        due_date=item.planned_date,
        payment_date=date.today(),
        payment_method=payment_method,
        transaction_ref=transaction_ref,
        status=PaymentStatus.CONFIRMED.value,
        schedule_item_id=item.id,
        invoice_timing=resolved_timing,
        invoice_id=invoice_id,
        invoice_due_date=invoice_due_date,
    )
    db.add(payment)

    item.actual_amount = pay_amount
    item.actual_date = date.today()
    item.payment_record_id = payment.id
    item.status = ScheduleItemStatus.PAID.value

    if po is not None:
        po.amount_paid = (po.amount_paid or Decimal("0")) + pay_amount

    if invoice_id is not None:
        invoice = await db.get(Invoice, invoice_id)
        if invoice is None:
            raise HTTPException(404, "invoice.not_found")
        item.invoice_id = invoice_id

    await db.flush()
    return item


async def link_invoice(
    db: AsyncSession,
    installment_no: int,
    invoice_id: UUID,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
) -> PaymentSchedule:
    parent = await _resolve_parent(db, contract_id=contract_id, po_id=po_id)
    item = await _find_schedule_item(db, parent, installment_no)
    if item is None:
        raise HTTPException(404, "schedule_item.not_found")

    invoice = await db.get(Invoice, invoice_id)
    if invoice is None:
        raise HTTPException(404, "invoice.not_found")

    item.invoice_id = invoice_id
    await db.flush()
    return item


def build_summary(contract: Contract, items: list[PaymentSchedule]) -> dict:
    from app.models import ContractType

    planned_total = sum(
        (s.confirmed_amount if s.confirmed_amount is not None else s.planned_amount for s in items),
        Decimal("0"),
    )
    paid_total = sum(
        (
            s.actual_amount or Decimal("0")
            for s in items
            if s.status in (ScheduleItemStatus.PAID.value, ScheduleItemStatus.PARTIALLY_PAID.value)
        ),
        Decimal("0"),
    )
    is_recurring = contract.contract_type == ContractType.RECURRING_SERVICE.value
    return {
        "contract_total": contract.total_amount,
        "planned_total": planned_total,
        "paid_total": paid_total,
        "remaining": planned_total - paid_total,
        "total_mismatch": False if is_recurring else (planned_total != contract.total_amount),
        "items": items,
    }


# A schedule row has no currency of its own: it belongs to a contract or an order.
_SCHEDULE_CURRENCY = func.coalesce(
    select(Contract.currency).where(Contract.id == PaymentSchedule.contract_id).scalar_subquery(),
    select(PurchaseOrder.currency)
    .where(PurchaseOrder.id == PaymentSchedule.po_id)
    .scalar_subquery(),
    "CNY",
)


async def forecast_currencies(db: AsyncSession) -> list[str]:
    """Currencies that actually carry scheduled or recorded money."""
    from_schedules = select(_SCHEDULE_CURRENCY).where(
        PaymentSchedule.status.in_((ScheduleItemStatus.PLANNED.value, ScheduleItemStatus.DUE.value))
    )
    from_records = select(PaymentRecord.currency).where(
        PaymentRecord.status.in_((PaymentStatus.PENDING.value, PaymentStatus.CONFIRMED.value))
    )
    found = {
        str(row) for row in (await db.execute(from_schedules)).scalars().all() if row is not None
    }
    found |= {
        str(row) for row in (await db.execute(from_records)).scalars().all() if row is not None
    }
    # CNY first: it is the default and keeps the list stable for the common case.
    return sorted(found, key=lambda item: (item != "CNY", item))


async def payment_forecast(
    db: AsyncSession,
    months: int = 6,
    *,
    anchor: date | None = None,
    past_months: int = 0,
    currency: str = "CNY",
) -> dict:
    today = date.today()
    anchor_month = (anchor or today).replace(day=1)

    start_offset = -abs(past_months)
    total = past_months + months

    month_buckets: list[dict] = []
    for i in range(total):
        offset = start_offset + i
        y = anchor_month.year + (anchor_month.month + offset - 1) // 12
        m = (anchor_month.month + offset - 1) % 12 + 1
        month_start = date(y, m, 1)
        if m == 12:
            month_end = date(y + 1, 1, 1)
        else:
            month_end = date(y, m + 1, 1)

        planned_from_schedule = select(
            func.coalesce(
                func.sum(
                    func.coalesce(PaymentSchedule.confirmed_amount, PaymentSchedule.planned_amount)
                ),
                0,
            )
        ).where(
            PaymentSchedule.planned_date >= month_start,
            PaymentSchedule.planned_date < month_end,
            PaymentSchedule.status.in_(
                (ScheduleItemStatus.PLANNED.value, ScheduleItemStatus.DUE.value)
            ),
            _SCHEDULE_CURRENCY == currency,
        )
        planned_from_pending_records = select(
            func.coalesce(func.sum(PaymentRecord.amount), 0)
        ).where(
            PaymentRecord.due_date >= month_start,
            PaymentRecord.due_date < month_end,
            PaymentRecord.status == PaymentStatus.PENDING.value,
            PaymentRecord.currency == currency,
        )
        planned_sched = Decimal(str((await db.execute(planned_from_schedule)).scalar()))
        planned_pending = Decimal(str((await db.execute(planned_from_pending_records)).scalar()))
        planned_forward = planned_sched + planned_pending

        paid_q = select(func.coalesce(func.sum(PaymentRecord.amount), 0)).where(
            PaymentRecord.payment_date >= month_start,
            PaymentRecord.payment_date < month_end,
            PaymentRecord.status == PaymentStatus.CONFIRMED.value,
            PaymentRecord.currency == currency,
        )
        paid = Decimal(str((await db.execute(paid_q)).scalar()))

        planned = planned_forward if planned_forward >= paid else paid
        remaining = planned - paid
        if remaining < 0:
            remaining = Decimal("0")

        month_buckets.append(
            {
                "month": f"{y}-{m:02d}",
                "planned": planned,
                "paid": paid,
                "remaining": remaining,
            }
        )

    grand_planned = sum((b["planned"] for b in month_buckets), Decimal("0"))
    grand_paid = sum((b["paid"] for b in month_buckets), Decimal("0"))

    paid_to_date_q = select(func.coalesce(func.sum(PaymentRecord.amount), 0)).where(
        PaymentRecord.status == PaymentStatus.CONFIRMED.value,
        PaymentRecord.currency == currency,
    )
    paid_to_date = Decimal(str((await db.execute(paid_to_date_q)).scalar()))

    undated_planned_q = select(func.coalesce(func.sum(PaymentSchedule.planned_amount), 0)).where(
        PaymentSchedule.planned_date.is_(None),
        PaymentSchedule.status.in_(
            (ScheduleItemStatus.PLANNED.value, ScheduleItemStatus.DUE.value)
        ),
        _SCHEDULE_CURRENCY == currency,
    )
    undated_planned = Decimal(str((await db.execute(undated_planned_q)).scalar()))

    if month_buckets:
        window_start = date.fromisoformat(f"{month_buckets[0]['month']}-01")
        last_month_str = month_buckets[-1]["month"]
        ly, lm = (int(x) for x in last_month_str.split("-"))
        if lm == 12:
            window_end = date(ly + 1, 1, 1)
        else:
            window_end = date(ly, lm + 1, 1)
        out_of_window_q = select(func.coalesce(func.sum(PaymentSchedule.planned_amount), 0)).where(
            PaymentSchedule.planned_date.isnot(None),
            (PaymentSchedule.planned_date < window_start)
            | (PaymentSchedule.planned_date >= window_end),
            PaymentSchedule.status.in_(
                (ScheduleItemStatus.PLANNED.value, ScheduleItemStatus.DUE.value)
            ),
            _SCHEDULE_CURRENCY == currency,
        )
        out_of_window_planned = Decimal(str((await db.execute(out_of_window_q)).scalar()))
    else:
        out_of_window_planned = Decimal("0")

    framework_total_q = select(func.coalesce(func.sum(Contract.total_amount), 0)).where(
        Contract.currency == currency, Contract.status == ContractStatus.ACTIVE.value
    )
    framework_total = Decimal(str((await db.execute(framework_total_q)).scalar()))

    contract_paid_q = select(func.coalesce(func.sum(PaymentRecord.amount), 0)).where(
        PaymentRecord.currency == currency,
        PaymentRecord.status == PaymentStatus.CONFIRMED.value,
        PaymentRecord.contract_id.isnot(None),
        PaymentRecord.contract_id.in_(
            select(Contract.id).where(Contract.status == ContractStatus.ACTIVE.value)
        ),
    )
    contract_paid = Decimal(str((await db.execute(contract_paid_q)).scalar()))
    grand_contract_remaining = framework_total - contract_paid
    if grand_contract_remaining < 0:
        grand_contract_remaining = Decimal("0")

    return {
        "months": month_buckets,
        "grand_planned": grand_planned,
        "grand_paid": grand_paid,
        "paid_to_date": paid_to_date,
        "undated_planned": undated_planned,
        "out_of_window_planned": out_of_window_planned,
        "grand_contract_remaining": grand_contract_remaining,
    }


async def invoice_forecast(
    db: AsyncSession,
    months: int = 6,
    *,
    anchor: date | None = None,
    past_months: int = 0,
) -> dict:
    today = date.today()
    anchor_month = (anchor or today).replace(day=1)

    start_offset = -abs(past_months)
    total = past_months + months

    active_po_statuses = [
        POStatus.CONFIRMED.value,
        # A shipped order is still inside its payment cycle; leaving it out would
        # drop it from the payment calendar.
        POStatus.SHIPPED.value,
        POStatus.PARTIALLY_RECEIVED.value,
        POStatus.FULLY_RECEIVED.value,
        POStatus.CLOSED.value,
    ]
    invoiced_statuses = [
        InvoiceStatus.DRAFT.value,
        InvoiceStatus.PENDING_MATCH.value,
        InvoiceStatus.MATCHED.value,
        InvoiceStatus.MISMATCHED.value,
        InvoiceStatus.APPROVED.value,
        InvoiceStatus.PAID.value,
    ]

    month_buckets: list[dict] = []
    for i in range(total):
        offset = start_offset + i
        y = anchor_month.year + (anchor_month.month + offset - 1) // 12
        m = (anchor_month.month + offset - 1) % 12 + 1
        month_start = date(y, m, 1)
        if m == 12:
            month_end = date(y + 1, 1, 1)
        else:
            month_end = date(y, m + 1, 1)

        from app.models import ContractType

        invoiceable_q = select(func.coalesce(func.sum(PurchaseOrder.total_amount), 0)).where(
            PurchaseOrder.created_at >= month_start,
            PurchaseOrder.created_at < month_end,
            PurchaseOrder.status.in_(active_po_statuses),
        )
        recurring_invoiceable_q = (
            select(
                func.coalesce(
                    func.sum(
                        func.coalesce(
                            PaymentSchedule.confirmed_amount, PaymentSchedule.planned_amount
                        )
                    ),
                    0,
                )
            )
            .join(Contract, Contract.id == PaymentSchedule.contract_id)
            .where(
                Contract.contract_type == ContractType.RECURRING_SERVICE.value,
                PaymentSchedule.status != ScheduleItemStatus.CANCELLED.value,
                PaymentSchedule.planned_date >= month_start,
                PaymentSchedule.planned_date < month_end,
            )
        )
        invoiceable = Decimal(str((await db.execute(invoiceable_q)).scalar())) + Decimal(
            str((await db.execute(recurring_invoiceable_q)).scalar())
        )

        invoiced_q = select(func.coalesce(func.sum(Invoice.total_amount), 0)).where(
            Invoice.invoice_date >= month_start,
            Invoice.invoice_date < month_end,
            Invoice.status.in_(invoiced_statuses),
        )
        invoiced = Decimal(str((await db.execute(invoiced_q)).scalar()))

        pending = invoiceable - invoiced
        if pending < 0:
            pending = Decimal("0")

        month_buckets.append(
            {
                "month": f"{y}-{m:02d}",
                "invoiceable": invoiceable,
                "invoiced": invoiced,
                "pending": pending,
            }
        )

    from app.models import ContractType

    grand_invoiceable_to_date_q = select(
        func.coalesce(func.sum(PurchaseOrder.total_amount), 0)
    ).where(PurchaseOrder.status.in_(active_po_statuses))
    grand_recurring_invoiceable_q = (
        select(
            func.coalesce(
                func.sum(
                    func.coalesce(PaymentSchedule.confirmed_amount, PaymentSchedule.planned_amount)
                ),
                0,
            )
        )
        .join(Contract, Contract.id == PaymentSchedule.contract_id)
        .where(
            Contract.contract_type == ContractType.RECURRING_SERVICE.value,
            PaymentSchedule.status != ScheduleItemStatus.CANCELLED.value,
        )
    )
    grand_invoiceable_to_date = Decimal(
        str((await db.execute(grand_invoiceable_to_date_q)).scalar())
    ) + Decimal(str((await db.execute(grand_recurring_invoiceable_q)).scalar()))

    grand_invoiced_to_date_q = select(func.coalesce(func.sum(Invoice.total_amount), 0)).where(
        Invoice.status.in_(invoiced_statuses)
    )
    grand_invoiced_to_date = Decimal(str((await db.execute(grand_invoiced_to_date_q)).scalar()))

    grand_pending_to_date = grand_invoiceable_to_date - grand_invoiced_to_date
    if grand_pending_to_date < 0:
        grand_pending_to_date = Decimal("0")

    window_invoiceable = sum((b["invoiceable"] for b in month_buckets), Decimal("0"))
    window_invoiced = sum((b["invoiced"] for b in month_buckets), Decimal("0"))

    return {
        "months": month_buckets,
        "window_invoiceable": window_invoiceable,
        "window_invoiced": window_invoiced,
        "grand_invoiceable_to_date": grand_invoiceable_to_date,
        "grand_invoiced_to_date": grand_invoiced_to_date,
        "grand_pending_to_date": grand_pending_to_date,
    }


async def upcoming_due_count(db: AsyncSession, within_days: int = 30) -> int:
    today = date.today()
    end = date.fromordinal(today.toordinal() + within_days)
    q = select(func.count(PaymentSchedule.id)).where(
        PaymentSchedule.planned_date.isnot(None),
        PaymentSchedule.planned_date >= today,
        PaymentSchedule.planned_date <= end,
        PaymentSchedule.status.in_(
            (ScheduleItemStatus.PLANNED.value, ScheduleItemStatus.DUE.value)
        ),
    )
    return int((await db.execute(q)).scalar() or 0)


__all__ = [
    "assert_no_active_approval",
    "build_summary",
    "build_summary_for",
    "delete_schedule_item",
    "execute_schedule_item",
    "get_contract_with_schedules",
    "link_invoice",
    "list_schedule",
    "lock_schedule_item",
    "payment_forecast",
    "replace_schedule",
    "upcoming_due_count",
    "update_schedule_item",
]
