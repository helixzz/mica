"""Recurring service contracts, monthly bills, pluggable exception rules, and service confirmation (ADR 0007)."""

from __future__ import annotations

import calendar
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.roles import FULL_ACCESS_ROLES, PROCUREMENT_EXEC_ROLES
from app.core.scoping import visible_contract_id_subquery
from app.i18n import t
from app.models import (
    ApprovalBizType,
    AuditLog,
    BillExceptionStatus,
    BillingCycle,
    BillingMode,
    Company,
    Contract,
    ContractStatus,
    ContractType,
    ContractVersion,
    ExceptionApprovalMode,
    FeishuPaymentApproval,
    FeishuPaymentApprovalItem,
    Invoice,
    NotificationCategory,
    PaymentRecord,
    PaymentSchedule,
    PaymentStatus,
    PaymentTriggerType,
    ScheduleItemStatus,
    Supplier,
    User,
    UserRole,
)
from app.schemas import (
    BatchConfirmServiceBillsIn,
    ConfirmServiceBillIn,
    ContractCreateIn,
    MonthlyBillOut,
    RecurringContractAmendIn,
    RecurringContractRenewIn,
)
from app.services import approval as approval_svc
from app.services.contracts import contract_snapshot
from app.services.feishu.payment_approval import ACTIVE_STAGES as FEISHU_ACTIVE_STAGES
from app.services.notifications import create_notification
from app.services.system_params import system_params

logger = logging.getLogger(__name__)

_BLOCKED_EXCEPTION_STATUSES = frozenset(
    {
        BillExceptionStatus.PENDING_APPROVAL.value,
        BillExceptionStatus.REJECTED.value,
        BillExceptionStatus.RETURNED.value,
    }
)


def _as_decimal(v: Decimal | int | float | str | None) -> Decimal:
    if v is None:
        return Decimal("0")
    return v if isinstance(v, Decimal) else Decimal(str(v))


def effective_schedule_amount(schedule: PaymentSchedule) -> Decimal:
    """Single source of truth for unpaid payable amount: COALESCE(confirmed_amount, planned_amount)."""
    if schedule.confirmed_amount is not None:
        return _as_decimal(schedule.confirmed_amount)
    return _as_decimal(schedule.planned_amount)


async def _audit(
    db: AsyncSession,
    actor: User,
    event_type: str,
    contract_id: UUID,
    comment: str | None = None,
    metadata: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_id=actor.id,
            actor_name=actor.display_name,
            event_type=event_type,
            resource_type="contract",
            resource_id=str(contract_id),
            comment=comment,
            metadata_json=metadata,
        )
    )


async def _load_contract_full(db: AsyncSession, contract_id: UUID) -> Contract | None:
    result = await db.execute(
        select(Contract)
        .where(Contract.id == contract_id)
        .options(
            selectinload(Contract.po),
            selectinload(Contract.supplier),
            selectinload(Contract.company),
            selectinload(Contract.cost_center),
            selectinload(Contract.department),
            selectinload(Contract.expense_type),
            selectinload(Contract.procurement_category),
            selectinload(Contract.owner),
            selectinload(Contract.schedules),
        )
    )
    return result.scalar_one_or_none()


async def _currency_to_cny_rate(db: AsyncSession, currency: str) -> Decimal:
    code = (currency or "CNY").upper()
    if code == "CNY":
        return Decimal("1")
    rates = await system_params.get(db, "currency.exchange_rates", {})
    if isinstance(rates, dict) and code in rates:
        try:
            rate = Decimal(str(rates[code]))
            if rate > 0:
                return rate
        except Exception:
            pass
    defaults = {
        "USD": Decimal("7.25"),
        "EUR": Decimal("7.85"),
        "HKD": Decimal("0.93"),
        "GBP": Decimal("9.15"),
        "JPY": Decimal("0.048"),
    }
    return defaults.get(code, Decimal("1"))


async def convert_to_cny(db: AsyncSession, amount: Decimal, currency: str) -> Decimal:
    rate = await _currency_to_cny_rate(db, currency)
    return (_as_decimal(amount) * rate).quantize(Decimal("0.0001"))


async def generate_bill_number(
    db: AsyncSession,
    contract: Contract,
    *,
    as_of: date | None = None,
) -> str:
    """Generate a unique per-period financial tracking number (e.g. ``<PREFIX>YYYYMMDD001``).

    Honors ``system_parameters['bill.number_prefix']`` first; otherwise derives
    ``<company.short_name or company.code>IV`` (fallback ``INV``). Deduplicates daily
    sequences across BOTH ``payment_schedules.bill_number`` and ``invoices.internal_number``.
    """
    raw_prefix = await system_params.get(db, "bill.number_prefix", "")
    if isinstance(raw_prefix, str) and raw_prefix.strip():
        prefix = raw_prefix.strip()
    else:
        comp = contract.company
        if comp is None and contract.company_id is not None:
            comp = await db.get(Company, contract.company_id)
        short = ""
        if comp is not None:
            short = (comp.short_name or comp.code or "").strip().upper()
            short = "".join(ch for ch in short if ch.isalnum())[:8]
        prefix = f"{short}IV" if short else "INV"

    day = as_of or datetime.now(UTC).date()
    full_prefix = f"{prefix}{day.year:04d}{day.month:02d}{day.day:02d}"

    max_sched = (
        await db.execute(
            select(func.max(PaymentSchedule.bill_number)).where(
                PaymentSchedule.bill_number.like(f"{full_prefix}%")
            )
        )
    ).scalar_one_or_none()
    max_inv = (
        await db.execute(
            select(func.max(Invoice.internal_number)).where(
                Invoice.internal_number.like(f"{full_prefix}%")
            )
        )
    ).scalar_one_or_none()

    max_seq = 0
    for candidate in (max_sched, max_inv):
        if candidate and len(candidate) == len(full_prefix) + 3:
            tail = candidate[-3:]
            if tail.isascii() and tail.isdecimal():
                max_seq = max(max_seq, int(tail))
    return f"{full_prefix}{max_seq + 1:03d}"


def _add_months(d: date, months: int, target_day: int) -> date:
    total_months = (d.year * 12 + (d.month - 1)) + months
    year = total_months // 12
    month = (total_months % 12) + 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(max(target_day, 1), last_day))


def _format_billing_period(d: date, cycle: str) -> str:
    if cycle == BillingCycle.ANNUAL.value:
        return f"{d.year:04d}"
    if cycle == BillingCycle.QUARTERLY.value:
        q = ((d.month - 1) // 3) + 1
        return f"{d.year:04d}-Q{q}"
    return f"{d.year:04d}-{d.month:02d}"


def _step_months(cycle: str) -> int:
    if cycle == BillingCycle.ANNUAL.value:
        return 12
    if cycle == BillingCycle.QUARTERLY.value:
        return 3
    if cycle == BillingCycle.BIMONTHLY.value:
        return 2
    return 1


async def create_recurring_contract(
    db: AsyncSession, actor: User, payload: ContractCreateIn
) -> Contract:
    """Create an offline-signed PO-free recurring service contract and optional initial schedules."""
    if actor.role not in PROCUREMENT_EXEC_ROLES:
        raise HTTPException(403, "insufficient_role")

    missing = [
        name
        for name, val in (
            ("supplier_id", payload.supplier_id),
            ("company_id", payload.company_id),
            ("department_id", payload.department_id),
            ("cost_center_id", payload.cost_center_id),
            ("owner_id", payload.owner_id),
            ("service_category", payload.service_category),
            ("billing_mode", payload.billing_mode),
            ("billing_cycle", payload.billing_cycle),
        )
        if val is None
    ]
    if missing:
        raise HTTPException(422, f"contract.recurring_missing_fields:{','.join(missing)}")

    supplier = await db.get(Supplier, payload.supplier_id)
    if supplier is None or supplier.is_deleted:
        raise HTTPException(404, "supplier.not_found")
    company = await db.get(Company, payload.company_id)
    if company is None:
        raise HTTPException(404, "company.not_found")
    owner = await db.get(User, payload.owner_id)
    if owner is None or not owner.is_active:
        raise HTTPException(404, "user.not_found")

    from app.services.flow import suggest_contract_number

    number = (payload.contract_number or "").strip() or await suggest_contract_number(db)
    dup = (
        await db.execute(select(Contract.id).where(Contract.contract_number == number))
    ).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(409, "contract.number_duplicate")

    currency = (payload.currency or "CNY").upper()
    est_period = payload.estimated_period_amount
    if est_period is None and payload.monthly_budget_cap is not None:
        est_period = payload.monthly_budget_cap
    if est_period is None:
        est_period = Decimal("0")

    contract = Contract(
        contract_number=number,
        po_id=None,
        supplier_id=supplier.id,
        company_id=company.id,
        contract_type=ContractType.RECURRING_SERVICE.value,
        service_category=payload.service_category,
        billing_mode=payload.billing_mode,
        billing_cycle=payload.billing_cycle,
        billing_day=payload.billing_day or 1,
        estimated_period_amount=est_period,
        monthly_budget_cap=payload.monthly_budget_cap,
        mom_increase_pct_threshold=payload.mom_increase_pct_threshold,
        mom_increase_min_abs_cny=payload.mom_increase_min_abs_cny,
        exception_approval_mode=payload.exception_approval_mode,
        auto_confirm_fixed=(
            payload.auto_confirm_fixed if payload.billing_mode == BillingMode.FIXED.value else False
        ),
        is_uncapped=payload.is_uncapped,
        cost_center_id=payload.cost_center_id,
        department_id=payload.department_id,
        expense_type_id=payload.expense_type_id,
        procurement_category_id=payload.procurement_category_id,
        owner_id=owner.id,
        collaborator_ids=(
            [str(uid) for uid in dict.fromkeys(payload.collaborator_ids)]
            if payload.collaborator_ids
            else None
        ),
        parent_contract_id=payload.parent_contract_id,
        renewal_reminder_days=payload.renewal_reminder_days,
        title=payload.title,
        status=ContractStatus.ACTIVE.value,
        currency=currency,
        total_amount=_as_decimal(payload.total_amount),
        signed_date=payload.signed_date,
        effective_date=payload.effective_date or date.today(),
        expiry_date=payload.expiry_date,
        notes=payload.notes,
    )
    db.add(contract)
    await db.flush()

    db.add(
        ContractVersion(
            contract_id=contract.id,
            version_number=1,
            change_type="created",
            change_reason="Recurring service contract registered",
            snapshot_json=contract_snapshot(contract),
            changed_by_id=actor.id,
        )
    )
    await _audit(
        db,
        actor,
        "contract.recurring_created",
        contract.id,
        metadata={
            "contract_number": contract.contract_number,
            "service_category": contract.service_category,
            "billing_mode": contract.billing_mode,
            "billing_cycle": contract.billing_cycle,
        },
    )

    if payload.auto_generate_schedules and contract.effective_date and contract.expiry_date:
        await _generate_schedules_locked(
            db, contract, start_date=contract.effective_date, end_date=contract.expiry_date
        )

    await db.commit()
    loaded = await _load_contract_full(db, contract.id)
    assert loaded is not None
    return loaded


async def _generate_schedules_locked(
    db: AsyncSession,
    contract: Contract,
    *,
    start_date: date,
    end_date: date,
) -> list[PaymentSchedule]:
    if end_date < start_date:
        raise HTTPException(422, "contract.invalid_date_range")

    cycle = contract.billing_cycle or BillingCycle.MONTHLY.value
    step = _step_months(cycle)
    billing_day = contract.billing_day or 1
    planned_amt = _as_decimal(contract.estimated_period_amount)

    existing_rows = (
        await db.execute(
            select(PaymentSchedule.installment_no, PaymentSchedule.billing_period).where(
                PaymentSchedule.contract_id == contract.id
            )
        )
    ).all()
    existing_periods = {row[1] for row in existing_rows if row[1]}
    next_installment = max((row[0] for row in existing_rows), default=0) + 1

    created: list[PaymentSchedule] = []
    cursor = date(
        start_date.year,
        start_date.month,
        min(billing_day, calendar.monthrange(start_date.year, start_date.month)[1]),
    )
    if cursor < start_date:
        cursor = _add_months(cursor, step, billing_day)

    guard = 0
    while cursor <= end_date and guard < 120:
        guard += 1
        period_key = _format_billing_period(cursor, cycle)
        if period_key not in existing_periods:
            sched = PaymentSchedule(
                contract_id=contract.id,
                po_id=None,
                installment_no=next_installment,
                label=f"{contract.title} ({period_key})"[:128],
                planned_amount=planned_amt,
                planned_date=cursor,
                trigger_type=PaymentTriggerType.FIXED_DATE.value,
                status=ScheduleItemStatus.PLANNED.value,
                billing_period=period_key,
                exception_status=BillExceptionStatus.NONE.value,
                confirmation_version=0,
            )
            db.add(sched)
            created.append(sched)
            existing_periods.add(period_key)
            next_installment += 1
        cursor = _add_months(cursor, step, billing_day)

    await db.flush()
    return created


async def generate_billing_schedules(
    db: AsyncSession,
    actor: User,
    contract_id: UUID,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
) -> list[PaymentSchedule]:
    if actor.role not in PROCUREMENT_EXEC_ROLES:
        raise HTTPException(403, "insufficient_role")

    contract = (
        await db.execute(select(Contract).where(Contract.id == contract_id).with_for_update())
    ).scalar_one_or_none()
    if contract is None:
        raise HTTPException(404, "contract.not_found")
    if contract.contract_type != ContractType.RECURRING_SERVICE.value:
        raise HTTPException(409, "contract.not_recurring_service")

    s_date = start_date or contract.effective_date or date.today()
    e_date = end_date or contract.expiry_date or _add_months(s_date, 11, contract.billing_day or 1)
    created = await _generate_schedules_locked(db, contract, start_date=s_date, end_date=e_date)
    if created:
        await _audit(
            db,
            actor,
            "recurring_bill.schedules_generated",
            contract.id,
            metadata={"count": len(created), "periods": [c.billing_period for c in created]},
        )
    await db.commit()
    return created


def _requested_cap(
    payload: RecurringContractAmendIn | RecurringContractRenewIn, contract: Contract
) -> tuple[Decimal | None, bool]:
    """The cap to apply, and whether a cap that was in force is being removed.

    The over_budget_cap rule takes NULL and 0 alike as "no cap". An omitted field keeps
    the current one.
    """
    current = contract.monthly_budget_cap
    if "monthly_budget_cap" not in payload.model_fields_set:
        return current, False
    cap = payload.monthly_budget_cap or None
    return cap, bool(current) and cap is None


def _assert_period_amount_not_cleared(
    payload: RecurringContractAmendIn | RecurringContractRenewIn, contract: Contract
) -> None:
    """Bills are planned from this amount, so "none" has no meaning; 0 does."""
    if (
        "estimated_period_amount" in payload.model_fields_set
        and payload.estimated_period_amount is None
        and contract.estimated_period_amount is not None
    ):
        raise HTTPException(422, "contract.estimated_period_amount_required")


async def amend_recurring_contract(
    db: AsyncSession,
    actor: User,
    contract_id: UUID,
    payload: RecurringContractAmendIn,
) -> Contract:
    """Mid-term amendment (e.g. adding IDC racks or upgrading bandwidth) without replacing contract."""
    if actor.role not in PROCUREMENT_EXEC_ROLES:
        raise HTTPException(403, "insufficient_role")

    contract = (
        await db.execute(select(Contract).where(Contract.id == contract_id).with_for_update())
    ).scalar_one_or_none()
    if contract is None:
        raise HTTPException(404, "contract.not_found")
    if contract.contract_type != ContractType.RECURRING_SERVICE.value:
        raise HTTPException(409, "contract.not_recurring_service")
    if contract.status != ContractStatus.ACTIVE.value:
        raise HTTPException(409, "contract.cannot_edit_terminal")

    _assert_period_amount_not_cleared(payload, contract)
    diff: dict[str, dict[str, object]] = {}
    if payload.estimated_period_amount is not None:
        diff["estimated_period_amount"] = {
            "old": str(contract.estimated_period_amount),
            "new": str(payload.estimated_period_amount),
        }
        contract.estimated_period_amount = payload.estimated_period_amount
    cap, cap_removed = _requested_cap(payload, contract)
    if cap != contract.monthly_budget_cap:
        old_cap = contract.monthly_budget_cap
        diff["monthly_budget_cap"] = {
            "old": str(old_cap) if old_cap is not None else None,
            "new": str(cap) if cap is not None else None,
        }
        contract.monthly_budget_cap = cap
    if cap_removed and contract.auto_confirm_fixed:
        # The cap kept a raised rent from becoming payable unseen. Without it, a person
        # has to confirm the bills.
        diff["auto_confirm_fixed"] = {"old": True, "new": False}
        contract.auto_confirm_fixed = False
    if payload.total_amount is not None:
        diff["total_amount"] = {
            "old": str(contract.total_amount),
            "new": str(payload.total_amount),
        }
        contract.total_amount = payload.total_amount

    updated_periods: list[str] = []
    if payload.update_unconfirmed_schedules and payload.estimated_period_amount is not None:
        rows = (
            (
                await db.execute(
                    select(PaymentSchedule).where(
                        PaymentSchedule.contract_id == contract.id,
                        PaymentSchedule.status == ScheduleItemStatus.PLANNED.value,
                        PaymentSchedule.service_confirmed_at.is_(None),
                        PaymentSchedule.billing_period.is_not(None),
                        PaymentSchedule.billing_period >= payload.effective_period,
                    )
                )
            )
            .scalars()
            .all()
        )
        for row in rows:
            row.planned_amount = payload.estimated_period_amount
            if row.billing_period:
                updated_periods.append(row.billing_period)

    contract.current_version += 1
    db.add(
        ContractVersion(
            contract_id=contract.id,
            version_number=contract.current_version,
            change_type="amendment",
            change_reason=payload.change_reason,
            change_summary=f"Effective {payload.effective_period}: updated {len(updated_periods)} unconfirmed period(s)",
            snapshot_json=contract_snapshot(contract),
            changed_by_id=actor.id,
        )
    )
    await _audit(
        db,
        actor,
        "contract.recurring_amended",
        contract.id,
        comment=payload.change_reason,
        metadata={
            "effective_period": payload.effective_period,
            "diff": diff,
            "updated_periods": updated_periods,
        },
    )
    await db.commit()
    loaded = await _load_contract_full(db, contract.id)
    assert loaded is not None
    return loaded


async def renew_recurring_contract(
    db: AsyncSession,
    actor: User,
    contract_id: UUID,
    payload: RecurringContractRenewIn,
) -> Contract:
    """One-click renewal: creates a child contract linked via ``parent_contract_id``.

    Keeps the original contract ``active`` until its final period settles so open
    tail bills are not frozen; renewal reminders automatically exclude contracts
    that already have an active child renewal.
    """
    if actor.role not in PROCUREMENT_EXEC_ROLES:
        raise HTTPException(403, "insufficient_role")

    old = await _load_contract_full(db, contract_id)
    if old is None:
        raise HTTPException(404, "contract.not_found")
    if old.contract_type != ContractType.RECURRING_SERVICE.value:
        raise HTTPException(409, "contract.not_recurring_service")
    _assert_period_amount_not_cleared(payload, old)
    cap, cap_removed = _requested_cap(payload, old)

    new_eff = payload.effective_date
    if new_eff is None:
        new_eff = (old.expiry_date + timedelta(days=1)) if old.expiry_date else date.today()

    new_exp = payload.expiry_date
    if new_exp is None:
        if old.effective_date and old.expiry_date and old.expiry_date > old.effective_date:
            duration_days = (old.expiry_date - old.effective_date).days
            new_exp = new_eff + timedelta(days=duration_days)
        else:
            new_exp = _add_months(new_eff, 12, new_eff.day) - timedelta(days=1)

    create_in = ContractCreateIn(
        po_id=None,
        contract_type="recurring_service",
        contract_number=payload.contract_number,
        title=payload.title or old.title,
        supplier_id=old.supplier_id,
        company_id=old.company_id,
        service_category=old.service_category,  # type: ignore[arg-type]
        billing_mode=old.billing_mode,  # type: ignore[arg-type]
        billing_cycle=old.billing_cycle,  # type: ignore[arg-type]
        billing_day=old.billing_day,
        estimated_period_amount=(
            payload.estimated_period_amount
            if payload.estimated_period_amount is not None
            else old.estimated_period_amount
        ),
        monthly_budget_cap=cap,
        mom_increase_pct_threshold=old.mom_increase_pct_threshold,
        mom_increase_min_abs_cny=old.mom_increase_min_abs_cny,
        exception_approval_mode=old.exception_approval_mode,  # type: ignore[arg-type]
        # As in an amendment: no automatic confirmation once its cap is gone.
        auto_confirm_fixed=old.auto_confirm_fixed and not cap_removed,
        is_uncapped=old.is_uncapped,
        cost_center_id=old.cost_center_id,
        department_id=old.department_id,
        expense_type_id=old.expense_type_id,
        procurement_category_id=old.procurement_category_id,
        owner_id=old.owner_id,
        collaborator_ids=(
            [UUID(str(uid)) for uid in old.collaborator_ids] if old.collaborator_ids else None
        ),
        parent_contract_id=old.id,
        renewal_reminder_days=old.renewal_reminder_days,
        currency=old.currency,
        total_amount=payload.total_amount if payload.total_amount is not None else old.total_amount,
        effective_date=new_eff,
        expiry_date=new_exp,
        notes=payload.notes if "notes" in payload.model_fields_set else old.notes,
        auto_generate_schedules=payload.auto_generate_schedules,
    )
    return await create_recurring_contract(db, actor, create_in)


# --------------------------------------------------------------------------- #
# Pluggable Bill Exception Rule Engine
# --------------------------------------------------------------------------- #


@dataclass(frozen=True)
class BillExceptionContext:
    contract: Contract
    schedule: PaymentSchedule
    confirmed_amount: Decimal
    prev_amount: Decimal | None
    cumulative_committed: Decimal
    cny_rate: Decimal
    default_mom_pct: Decimal
    default_mom_min_abs_cny: Decimal
    check_cumulative_total: bool


BillExceptionRule = Callable[[BillExceptionContext], dict[str, object] | None]


def _rule_over_budget_cap(ctx: BillExceptionContext) -> dict[str, object] | None:
    cap = ctx.contract.monthly_budget_cap
    if cap is None or cap <= 0:
        return None
    if ctx.confirmed_amount > cap:
        return {
            "rule": "over_budget_cap",
            "limit": str(cap),
            "actual": str(ctx.confirmed_amount),
            "overage": str((ctx.confirmed_amount - cap).quantize(Decimal("0.01"))),
            "currency": ctx.contract.currency,
        }
    return None


def _rule_mom_spike(ctx: BillExceptionContext) -> dict[str, object] | None:
    if ctx.prev_amount is None or ctx.prev_amount <= 0:
        return None
    if ctx.confirmed_amount <= ctx.prev_amount:
        return None
    pct_thresh = (
        ctx.contract.mom_increase_pct_threshold
        if ctx.contract.mom_increase_pct_threshold is not None
        else ctx.default_mom_pct
    )
    min_abs_cny = (
        ctx.contract.mom_increase_min_abs_cny
        if ctx.contract.mom_increase_min_abs_cny is not None
        else ctx.default_mom_min_abs_cny
    )
    diff = ctx.confirmed_amount - ctx.prev_amount
    pct = (diff / ctx.prev_amount) * Decimal("100")
    diff_cny = diff * ctx.cny_rate
    if pct >= pct_thresh and diff_cny >= min_abs_cny:
        return {
            "rule": "mom_spike",
            "prev_amount": str(ctx.prev_amount),
            "actual": str(ctx.confirmed_amount),
            "pct_increase": str(pct.quantize(Decimal("0.1"))),
            "threshold_pct": str(pct_thresh),
            "currency": ctx.contract.currency,
        }
    return None


def _rule_over_contract_total(ctx: BillExceptionContext) -> dict[str, object] | None:
    if not ctx.check_cumulative_total or ctx.contract.is_uncapped:
        return None
    total_cap = _as_decimal(ctx.contract.total_amount)
    if total_cap <= 0:
        return None
    projected = ctx.cumulative_committed + ctx.confirmed_amount
    if projected > total_cap:
        return {
            "rule": "over_contract_total",
            "contract_total": str(total_cap),
            "projected_total": str(projected),
            "currency": ctx.contract.currency,
        }
    return None


BILL_EXCEPTION_RULES: list[BillExceptionRule] = [
    _rule_over_budget_cap,
    _rule_mom_spike,
    _rule_over_contract_total,
]


async def evaluate_bill_exceptions(
    db: AsyncSession,
    contract: Contract,
    schedule: PaymentSchedule,
    confirmed_amount: Decimal,
) -> list[dict[str, object]]:
    """Run all registered exception rules against a candidate confirmed amount."""
    # Find previous confirmed/paid period by billing_period DESC
    prev_amount: Decimal | None = None
    if schedule.billing_period:
        prev_row = (
            await db.execute(
                select(PaymentSchedule)
                .where(
                    PaymentSchedule.contract_id == contract.id,
                    PaymentSchedule.id != schedule.id,
                    PaymentSchedule.billing_period.is_not(None),
                    PaymentSchedule.billing_period < schedule.billing_period,
                    or_(
                        PaymentSchedule.actual_amount.is_not(None),
                        PaymentSchedule.confirmed_amount.is_not(None),
                    ),
                    PaymentSchedule.status != ScheduleItemStatus.CANCELLED.value,
                )
                .order_by(PaymentSchedule.billing_period.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if prev_row is not None:
            raw_prev = (
                prev_row.actual_amount
                if prev_row.actual_amount is not None
                else prev_row.confirmed_amount
            )
            if raw_prev is not None and raw_prev > 0:
                prev_amount = _as_decimal(raw_prev)

    # Cumulative paid + confirmed unpaid (excluding current schedule)
    other_rows = (
        (
            await db.execute(
                select(PaymentSchedule).where(
                    PaymentSchedule.contract_id == contract.id,
                    PaymentSchedule.id != schedule.id,
                    PaymentSchedule.status != ScheduleItemStatus.CANCELLED.value,
                )
            )
        )
        .scalars()
        .all()
    )
    cumulative = Decimal("0")
    for row in other_rows:
        if row.status in (ScheduleItemStatus.PAID.value, ScheduleItemStatus.PARTIALLY_PAID.value):
            cumulative += _as_decimal(row.actual_amount)
        elif row.service_confirmed_at is not None and row.confirmed_amount is not None:
            cumulative += _as_decimal(row.confirmed_amount)

    default_pct = Decimal(
        str(await system_params.get_int_or(db, "recurring.default_mom_increase_pct", 20))
    )
    default_abs = Decimal(
        str(await system_params.get_int_or(db, "recurring.default_mom_min_abs_cny", 2000))
    )
    check_cum = await system_params.get_bool_or(db, "recurring.check_cumulative_total", False)
    cny_rate = await _currency_to_cny_rate(db, contract.currency)

    ctx = BillExceptionContext(
        contract=contract,
        schedule=schedule,
        confirmed_amount=confirmed_amount,
        prev_amount=prev_amount,
        cumulative_committed=cumulative,
        cny_rate=cny_rate,
        default_mom_pct=default_pct,
        default_mom_min_abs_cny=default_abs,
        check_cumulative_total=check_cum,
    )
    findings: list[dict[str, object]] = []
    for rule_fn in BILL_EXCEPTION_RULES:
        finding = rule_fn(ctx)
        if finding is not None:
            findings.append(finding)
    return findings


# --------------------------------------------------------------------------- #
# Payment Gate (shared across execute_schedule_item & Feishu payment flows)
# --------------------------------------------------------------------------- #


def assert_schedule_payable(
    schedule: PaymentSchedule,
    contract: Contract | None,
    *,
    requested_amount: Decimal | None = None,
) -> None:
    """Enforce recurring service confirmation, exception approval, and amount lock."""
    if contract is None or contract.contract_type != ContractType.RECURRING_SERVICE.value:
        return

    if schedule.service_confirmed_at is None:
        raise HTTPException(409, "schedule_item.service_confirmation_required")
    if schedule.exception_status in _BLOCKED_EXCEPTION_STATUSES:
        raise HTTPException(409, "schedule_item.exception_approval_required")

    confirmed = schedule.confirmed_amount
    if confirmed is None or confirmed <= 0:
        raise HTTPException(422, "schedule_item.confirmed_amount_required")
    if requested_amount is not None and _as_decimal(requested_amount) != _as_decimal(confirmed):
        raise HTTPException(409, "schedule_item.amount_locked_to_confirmed")


def is_recurring_schedule_eligible_for_payment(
    schedule: PaymentSchedule, contract: Contract | None
) -> bool:
    if contract is None or contract.contract_type != ContractType.RECURRING_SERVICE.value:
        return True
    if schedule.service_confirmed_at is None:
        return False
    if schedule.exception_status in _BLOCKED_EXCEPTION_STATUSES:
        return False
    return schedule.confirmed_amount is not None and schedule.confirmed_amount > 0


# --------------------------------------------------------------------------- #
# Service Confirmation, Undo & Batch Confirmation
# --------------------------------------------------------------------------- #


async def _has_active_payment_or_feishu(db: AsyncSession, schedule_id: UUID) -> bool:
    pmt_exists = (
        await db.execute(
            select(PaymentRecord.id)
            .where(
                PaymentRecord.schedule_item_id == schedule_id,
                PaymentRecord.status != PaymentStatus.CANCELLED.value,
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if pmt_exists is not None:
        return True
    feishu_exists = (
        await db.execute(
            select(FeishuPaymentApprovalItem.id)
            .join(
                FeishuPaymentApproval,
                FeishuPaymentApproval.id == FeishuPaymentApprovalItem.approval_id,
            )
            .where(
                FeishuPaymentApprovalItem.payment_schedule_id == schedule_id,
                FeishuPaymentApproval.business_stage.in_(FEISHU_ACTIVE_STAGES),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    return feishu_exists is not None


async def _assert_can_confirm_service(user: User, contract: Contract) -> None:
    """Confirm right is decoupled from department/role: ONLY procurement exec fallback,
    the contract's designated owner, or an explicitly listed backup collaborator."""
    if user.role in PROCUREMENT_EXEC_ROLES:
        return
    if contract.owner_id == user.id:
        return
    if str(user.id) in (contract.collaborator_ids or []):
        return
    raise HTTPException(403, "insufficient_role")


def _shift_billing_period(period: str, cycle: str, month_offset: int) -> str:
    """Shift a billing_period string (YYYY-MM / YYYY-Qn / YYYY) by ``month_offset`` months."""
    p = (period or "").strip()
    if not p:
        return p
    if "-Q" in p and len(p) == 7:
        try:
            year = int(p[:4])
            q = int(p[-1])
            start_month = (q - 1) * 3 + 1
            total = year * 12 + (start_month - 1) + month_offset
            ny, nm = total // 12, (total % 12) + 1
            return f"{ny:04d}-Q{((nm - 1) // 3) + 1}"
        except ValueError:
            return p
    if len(p) == 7 and p[4] == "-":
        try:
            year, month = int(p[:4]), int(p[5:7])
            total = year * 12 + (month - 1) + month_offset
            ny, nm = total // 12, (total % 12) + 1
            if cycle == BillingCycle.QUARTERLY.value:
                return f"{ny:04d}-Q{((nm - 1) // 3) + 1}"
            return f"{ny:04d}-{nm:02d}"
        except ValueError:
            return p
    if len(p) == 4 and p.isdecimal():
        year_delta = (
            month_offset // 12 if month_offset % 12 == 0 else (1 if month_offset > 0 else -1)
        )
        return f"{int(p) + year_delta:04d}"
    return p


async def _apply_billing_period_update(
    db: AsyncSession,
    schedule: PaymentSchedule,
    contract: Contract,
    new_period: str,
) -> str | None:
    clean_period = new_period.strip()
    old_period = schedule.billing_period
    if not clean_period or clean_period == old_period:
        return old_period

    dup = (
        await db.execute(
            select(PaymentSchedule.id).where(
                PaymentSchedule.contract_id == contract.id,
                PaymentSchedule.billing_period == clean_period,
                PaymentSchedule.status != ScheduleItemStatus.CANCELLED.value,
                PaymentSchedule.id != schedule.id,
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(409, f"recurring_bill.billing_period_duplicate:{clean_period}")

    schedule.billing_period = clean_period
    # Update auto-generated label "<title> (<old_period>)" cleanly if it carried the old period.
    if old_period and schedule.label and old_period in schedule.label:
        schedule.label = schedule.label.replace(old_period, clean_period)[:128]
    elif not schedule.label:
        schedule.label = f"{contract.title} ({clean_period})"[:128]
    # Sessions run with ``autoflush=False``: a batch shift must release this period
    # before the next bill checks whether it is free.
    await db.flush()
    return old_period


async def update_bill_billing_period(
    db: AsyncSession,
    actor: User,
    schedule_id: UUID,
    new_period: str,
) -> PaymentSchedule:
    """Update a recurring bill's billing_period (e.g. 2026-12 -> 2026-11 for arrears billing)."""
    schedule = (
        await db.execute(
            select(PaymentSchedule).where(PaymentSchedule.id == schedule_id).with_for_update()
        )
    ).scalar_one_or_none()
    if schedule is None or schedule.contract_id is None:
        raise HTTPException(404, "schedule_item.not_found")
    contract = await _load_contract_full(db, schedule.contract_id)
    if contract is None or contract.contract_type != ContractType.RECURRING_SERVICE.value:
        raise HTTPException(409, "contract.not_recurring_service")
    await _assert_can_confirm_service(actor, contract)
    if schedule.status == ScheduleItemStatus.PAID.value:
        raise HTTPException(409, "schedule_item.already_paid")

    old_period = await _apply_billing_period_update(db, schedule, contract, new_period)
    if old_period != schedule.billing_period:
        await _audit(
            db,
            actor,
            "recurring_bill.billing_period_updated",
            contract.id,
            comment=f"{old_period or '-'} -> {schedule.billing_period}",
            metadata={
                "schedule_id": str(schedule.id),
                "old_billing_period": old_period,
                "new_billing_period": schedule.billing_period,
            },
        )
    await db.commit()
    await db.refresh(schedule)
    return schedule


async def batch_update_billing_periods(
    db: AsyncSession,
    actor: User,
    *,
    schedule_ids: list[UUID],
    month_offset: int | None = None,
    billing_period: str | None = None,
) -> list[PaymentSchedule]:
    """Batch shift or set billing_period on multiple recurring bills (e.g. shift -1 month)."""
    if (month_offset is None or month_offset == 0) and not (
        billing_period and billing_period.strip()
    ):
        raise HTTPException(400, "recurring_bill.period_change_required")

    unique_ids = list(dict.fromkeys(schedule_ids))
    schedules = (
        (
            await db.execute(
                select(PaymentSchedule).where(PaymentSchedule.id.in_(unique_ids)).with_for_update()
            )
        )
        .scalars()
        .all()
    )
    if not schedules:
        return []

    contract_ids = {s.contract_id for s in schedules if s.contract_id is not None}
    contracts = (
        (await db.execute(select(Contract).where(Contract.id.in_(contract_ids)))).scalars().all()
        if contract_ids
        else []
    )
    contract_by_id = {c.id: c for c in contracts}

    # Pre-check permissions and compute target periods before mutating.
    targets: list[tuple[PaymentSchedule, Contract, str]] = []
    for sched in schedules:
        if sched.contract_id is None:
            raise HTTPException(409, "contract.not_recurring_service")
        contract = contract_by_id.get(sched.contract_id)
        if contract is None or contract.contract_type != ContractType.RECURRING_SERVICE.value:
            raise HTTPException(409, "contract.not_recurring_service")
        await _assert_can_confirm_service(actor, contract)
        if sched.status == ScheduleItemStatus.PAID.value:
            raise HTTPException(409, "schedule_item.already_paid")
        if billing_period and billing_period.strip():
            target_p = billing_period.strip()
        else:
            base_p = sched.billing_period or (
                _format_billing_period(sched.planned_date, contract.billing_cycle or "monthly")
                if sched.planned_date
                else ""
            )
            if not base_p:
                raise HTTPException(400, "recurring_bill.period_change_required")
            target_p = _shift_billing_period(
                base_p, contract.billing_cycle or BillingCycle.MONTHLY.value, int(month_offset or 0)
            )
        targets.append((sched, contract, target_p))

    # Apply in shift direction order so shifting an entire contract's 12 months by -1/+1 never self-collides!
    if month_offset is not None and month_offset < 0:
        targets.sort(key=lambda item: item[0].billing_period or "")
    elif month_offset is not None and month_offset > 0:
        targets.sort(key=lambda item: item[0].billing_period or "", reverse=True)

    updated: list[PaymentSchedule] = []
    for sched, contract, target_p in targets:
        old_p = await _apply_billing_period_update(db, sched, contract, target_p)
        if old_p != sched.billing_period:
            await _audit(
                db,
                actor,
                "recurring_bill.billing_period_updated",
                contract.id,
                comment=f"{old_p or '-'} -> {sched.billing_period}",
                metadata={
                    "schedule_id": str(sched.id),
                    "old_billing_period": old_p,
                    "new_billing_period": sched.billing_period,
                },
            )
        updated.append(sched)

    await db.commit()
    for sched in updated:
        await db.refresh(sched)
    return updated


async def confirm_service_bill(
    db: AsyncSession,
    actor: User,
    schedule_id: UUID,
    payload: ConfirmServiceBillIn,
) -> PaymentSchedule:
    """Confirm or revise & resubmit a recurring service bill (row-locked, TOCTOU-safe)."""
    schedule = (
        await db.execute(
            select(PaymentSchedule).where(PaymentSchedule.id == schedule_id).with_for_update()
        )
    ).scalar_one_or_none()
    if schedule is None or schedule.contract_id is None:
        raise HTTPException(404, "schedule_item.not_found")

    contract = await _load_contract_full(db, schedule.contract_id)
    if contract is None or contract.contract_type != ContractType.RECURRING_SERVICE.value:
        raise HTTPException(409, "contract.not_recurring_service")

    await _assert_can_confirm_service(actor, contract)

    if schedule.status in (ScheduleItemStatus.PAID.value, ScheduleItemStatus.PARTIALLY_PAID.value):
        raise HTTPException(409, "schedule_item.already_paid")
    if await _has_active_payment_or_feishu(db, schedule.id):
        raise HTTPException(409, "schedule_item.payment_in_progress")

    amount = (
        _as_decimal(payload.confirmed_amount)
        if payload.confirmed_amount is not None
        else (
            _as_decimal(schedule.confirmed_amount)
            if schedule.confirmed_amount is not None
            else _as_decimal(schedule.planned_amount)
        )
    )
    if amount <= 0:
        raise HTTPException(422, "schedule_item.confirmed_amount_required")

    is_resubmit = schedule.exception_status in (
        BillExceptionStatus.REJECTED.value,
        BillExceptionStatus.RETURNED.value,
    )
    if (
        is_resubmit
        and amount == _as_decimal(schedule.confirmed_amount)
        and not (payload.note and payload.note.strip())
    ):
        raise HTTPException(422, "recurring_bill.resubmit_note_required")

    # Cancel any leftover pending approval instance for this schedule before re-evaluating
    await approval_svc.cancel_pending_instances_for_biz(
        db, ApprovalBizType.RECURRING_BILL.value, schedule.id, reason="resubmitted"
    )

    old_confirmed = schedule.confirmed_amount
    schedule.confirmed_amount = amount
    schedule.service_confirmed_at = datetime.now(UTC)
    schedule.service_confirmed_by_id = actor.id
    if payload.billing_period is not None and payload.billing_period.strip():
        await _apply_billing_period_update(db, schedule, contract, payload.billing_period)
    if payload.note is not None:
        schedule.service_confirm_note = payload.note.strip() or None
    if payload.bill_document_id is not None:
        schedule.bill_document_id = payload.bill_document_id

    if payload.bill_number and payload.bill_number.strip():
        custom_no = payload.bill_number.strip()
        dup = (
            await db.execute(
                select(PaymentSchedule.id).where(
                    PaymentSchedule.bill_number == custom_no,
                    PaymentSchedule.id != schedule.id,
                )
            )
        ).scalar_one_or_none()
        if dup is not None:
            raise HTTPException(409, "recurring_bill.bill_number_duplicate")
        schedule.bill_number = custom_no
    elif not schedule.bill_number:
        schedule.bill_number = await generate_bill_number(db, contract)

    schedule.confirmation_version = (schedule.confirmation_version or 0) + 1

    findings = await evaluate_bill_exceptions(db, contract, schedule, amount)
    mode = contract.exception_approval_mode or ExceptionApprovalMode.AUTO_THRESHOLD.value
    needs_approval = False
    if mode == ExceptionApprovalMode.ALWAYS.value:
        needs_approval = True
    elif mode == ExceptionApprovalMode.AUTO_THRESHOLD.value and findings:
        needs_approval = True

    new_instance_id: UUID | None = None
    if needs_approval:
        # Always bind submitter to the ACTUAL confirmer (actor) so SoD self-approval guard
        # prevents whoever confirmed the over-budget bill from approving it themselves.
        label_period = schedule.billing_period or f"#{schedule.installment_no}"
        inst = await approval_svc.create_instance_for_pr(
            db,
            submitter=actor,
            biz_type=ApprovalBizType.RECURRING_BILL.value,
            biz_id=schedule.id,
            biz_number=schedule.bill_number or contract.contract_number,
            title=f"{contract.title} ({label_period})",
            amount=amount,
            requester_id=actor.id,
            department_id=contract.department_id,
            cost_center_id=contract.cost_center_id,
            company_id=contract.company_id,
        )
        new_instance_id = inst.id
        schedule.active_approval_instance_id = inst.id
        schedule.exception_status = BillExceptionStatus.PENDING_APPROVAL.value
        schedule.exception_reasons_json = findings or [{"rule": "always_require_approval"}]
    else:
        schedule.active_approval_instance_id = None
        schedule.exception_status = (
            BillExceptionStatus.WARN_ONLY.value if findings else BillExceptionStatus.NONE.value
        )
        schedule.exception_reasons_json = findings or None

    await _audit(
        db,
        actor,
        "recurring_bill.resubmitted" if is_resubmit else "recurring_bill.confirmed",
        contract.id,
        comment=schedule.service_confirm_note,
        metadata={
            "schedule_id": str(schedule.id),
            "billing_period": schedule.billing_period,
            "bill_number": schedule.bill_number,
            "confirmation_version": schedule.confirmation_version,
            "old_confirmed_amount": str(old_confirmed) if old_confirmed is not None else None,
            "new_confirmed_amount": str(amount),
            "exception_status": schedule.exception_status,
            "exception_findings": findings,
            "approval_instance_id": str(new_instance_id) if new_instance_id else None,
        },
    )
    await db.commit()
    await db.refresh(schedule)
    return schedule


async def unconfirm_service_bill(
    db: AsyncSession, actor: User, schedule_id: UUID
) -> PaymentSchedule:
    """Undo a recent service confirmation (e.g. 5-second Undo Toast on fixed bills)."""
    schedule = (
        await db.execute(
            select(PaymentSchedule).where(PaymentSchedule.id == schedule_id).with_for_update()
        )
    ).scalar_one_or_none()
    if schedule is None or schedule.contract_id is None:
        raise HTTPException(404, "schedule_item.not_found")
    contract = await _load_contract_full(db, schedule.contract_id)
    if contract is None or contract.contract_type != ContractType.RECURRING_SERVICE.value:
        raise HTTPException(409, "contract.not_recurring_service")
    await _assert_can_confirm_service(actor, contract)

    if schedule.status in (ScheduleItemStatus.PAID.value, ScheduleItemStatus.PARTIALLY_PAID.value):
        raise HTTPException(409, "schedule_item.already_paid")
    if await _has_active_payment_or_feishu(db, schedule.id):
        raise HTTPException(409, "schedule_item.payment_in_progress")

    await approval_svc.cancel_pending_instances_for_biz(
        db, ApprovalBizType.RECURRING_BILL.value, schedule.id, reason="unconfirmed"
    )
    schedule.confirmed_amount = None
    schedule.service_confirmed_at = None
    schedule.service_confirmed_by_id = None
    schedule.exception_status = BillExceptionStatus.NONE.value
    schedule.exception_reasons_json = None
    schedule.active_approval_instance_id = None

    await _audit(
        db,
        actor,
        "recurring_bill.unconfirmed",
        contract.id,
        metadata={"schedule_id": str(schedule.id), "billing_period": schedule.billing_period},
    )
    await db.commit()
    await db.refresh(schedule)
    return schedule


async def batch_confirm_fixed_bills(
    db: AsyncSession, actor: User, payload: BatchConfirmServiceBillsIn
) -> list[PaymentSchedule]:
    """Batch-confirm multiple fixed recurring bills in one click."""
    results: list[PaymentSchedule] = []
    for sid in payload.schedule_ids:
        item = await confirm_service_bill(db, actor, sid, ConfirmServiceBillIn(note=payload.note))
        results.append(item)
    return results


# --------------------------------------------------------------------------- #
# Monthly Bills Workbench Query
# --------------------------------------------------------------------------- #


async def get_recurring_access(db: AsyncSession, actor: User) -> dict[str, object]:
    """Lightweight capability probe for navigation (never exposes contract details)."""
    from app.core.scoping import has_assigned_recurring_contract

    if actor.role in FULL_ACCESS_ROLES or actor.role in (
        UserRole.DEPT_MANAGER.value,
        UserRole.IT_SPECIALIST.value,
    ):
        has_access = True
    else:
        has_access = await has_assigned_recurring_contract(db, actor)

    if not has_access:
        return {"has_recurring_access": False, "pending_count": 0}

    current_period = datetime.now(UTC).date().strftime("%Y-%m")
    bills = await list_monthly_bills(db, actor, billing_period=current_period)
    pending = sum(
        1
        for b in bills
        if b.status != ScheduleItemStatus.PAID.value
        and (
            b.service_confirmed_at is None
            or b.exception_status
            in (BillExceptionStatus.RETURNED.value, BillExceptionStatus.REJECTED.value)
        )
    )
    return {"has_recurring_access": True, "pending_count": pending}


async def list_monthly_bills(
    db: AsyncSession,
    actor: User,
    *,
    billing_period: str | None = None,
    contract_id: UUID | None = None,
) -> list[MonthlyBillOut]:
    from app.core.scoping import has_assigned_recurring_contract

    if actor.role == UserRole.REQUESTER.value and not await has_assigned_recurring_contract(
        db, actor
    ):
        raise HTTPException(403, "insufficient_role")

    stmt = (
        select(PaymentSchedule, Contract)
        .join(Contract, Contract.id == PaymentSchedule.contract_id)
        .where(
            Contract.contract_type == ContractType.RECURRING_SERVICE.value,
            PaymentSchedule.status != ScheduleItemStatus.CANCELLED.value,
        )
        .options(
            selectinload(PaymentSchedule.service_confirmed_by),
            selectinload(Contract.supplier),
            selectinload(Contract.company),
            selectinload(Contract.cost_center),
            selectinload(Contract.owner),
        )
    )
    if billing_period:
        stmt = stmt.where(PaymentSchedule.billing_period == billing_period)
    if contract_id:
        stmt = stmt.where(Contract.id == contract_id)

    if actor.role not in FULL_ACCESS_ROLES:
        vis_sub = await visible_contract_id_subquery(db, actor)
        if vis_sub is not None:
            stmt = stmt.where(Contract.id.in_(vis_sub))

    rows = (
        await db.execute(
            stmt.order_by(
                PaymentSchedule.billing_period.desc().nulls_last(),
                PaymentSchedule.planned_date.asc().nulls_last(),
                Contract.contract_number.asc(),
            )
        )
    ).all()

    sched_ids = [r[0].id for r in rows]
    feishu_map: dict[UUID, tuple[str | None, str | None]] = {}
    if sched_ids:
        f_rows = (
            await db.execute(
                select(
                    FeishuPaymentApprovalItem.payment_schedule_id,
                    FeishuPaymentApproval.serial_number,
                    FeishuPaymentApproval.business_stage,
                )
                .join(
                    FeishuPaymentApproval,
                    FeishuPaymentApproval.id == FeishuPaymentApprovalItem.approval_id,
                )
                .where(
                    FeishuPaymentApprovalItem.payment_schedule_id.in_(sched_ids),
                    FeishuPaymentApproval.business_stage.in_(FEISHU_ACTIVE_STAGES),
                )
            )
        ).all()
        for sid, serial, stage in f_rows:
            if sid is not None:
                feishu_map[sid] = (serial, stage)

    out: list[MonthlyBillOut] = []
    for sched, contract in rows:
        serial, stage = feishu_map.get(sched.id, (None, None))
        out.append(
            MonthlyBillOut(
                schedule_id=sched.id,
                contract_id=contract.id,
                contract_number=contract.contract_number,
                contract_title=contract.title,
                service_category=contract.service_category,
                billing_mode=contract.billing_mode,
                billing_cycle=contract.billing_cycle,
                supplier_id=contract.supplier_id,
                supplier_name=contract.supplier.name if contract.supplier else "",
                company_id=contract.company_id,
                company_name=contract.company.name_zh if contract.company else None,
                cost_center_id=contract.cost_center_id,
                cost_center_name=contract.cost_center.label_zh if contract.cost_center else None,
                owner_id=contract.owner_id,
                owner_name=contract.owner.display_name if contract.owner else None,
                collaborator_ids=list(contract.collaborator_ids or []),
                currency=contract.currency,
                installment_no=sched.installment_no,
                billing_period=sched.billing_period,
                bill_number=sched.bill_number,
                label=sched.label,
                planned_amount=_as_decimal(sched.planned_amount),
                confirmed_amount=sched.confirmed_amount,
                effective_amount=effective_schedule_amount(sched),
                actual_amount=sched.actual_amount,
                monthly_budget_cap=contract.monthly_budget_cap,
                planned_date=sched.planned_date,
                status=sched.status,
                service_confirmed_at=sched.service_confirmed_at,
                service_confirmed_by_name=(
                    sched.service_confirmed_by.display_name if sched.service_confirmed_by else None
                ),
                service_confirm_note=sched.service_confirm_note,
                bill_document_id=sched.bill_document_id,
                invoice_id=sched.invoice_id,
                payment_record_id=sched.payment_record_id,
                exception_status=sched.exception_status,
                exception_reasons_json=sched.exception_reasons_json,
                active_approval_instance_id=sched.active_approval_instance_id,
                confirmation_version=sched.confirmation_version,
                feishu_approval_serial=serial,
                feishu_approval_stage=stage,
                auto_confirm_fixed=contract.auto_confirm_fixed,
            )
        )
    return out


# --------------------------------------------------------------------------- #
# Scheduled Job: Auto-Confirm Fixed Bills + Monthly Bill Reminders
# --------------------------------------------------------------------------- #


async def process_recurring_bills_daily(db: AsyncSession) -> dict[str, int]:
    """Auto-confirm eligible fixed bills and remind owners of unconfirmed bills due soon."""
    today = datetime.now(UTC).date()
    auto_days = await system_params.get_int_or(db, "recurring.auto_confirm_days_before_due", 3)
    remind_days = await system_params.get_int_or(db, "recurring.bill_reminder_days_before_due", 5)

    auto_cutoff = today + timedelta(days=auto_days)
    remind_cutoff = today + timedelta(days=remind_days)

    rows = (
        await db.execute(
            select(PaymentSchedule, Contract)
            .join(Contract, Contract.id == PaymentSchedule.contract_id)
            .where(
                Contract.contract_type == ContractType.RECURRING_SERVICE.value,
                Contract.status == ContractStatus.ACTIVE.value,
                PaymentSchedule.status == ScheduleItemStatus.PLANNED.value,
                PaymentSchedule.service_confirmed_at.is_(None),
                PaymentSchedule.planned_date.is_not(None),
                PaymentSchedule.planned_date <= max(auto_cutoff, remind_cutoff),
            )
            .options(selectinload(Contract.owner), selectinload(Contract.company))
        )
    ).all()

    auto_confirmed = 0
    reminded = 0
    for sched, contract in rows:
        if (
            contract.billing_mode == BillingMode.FIXED.value
            and contract.auto_confirm_fixed
            and sched.planned_date is not None
            and sched.planned_date <= auto_cutoff
            and _as_decimal(sched.planned_amount) > 0
            and contract.owner is not None
        ):
            try:
                await confirm_service_bill(
                    db,
                    contract.owner,
                    sched.id,
                    ConfirmServiceBillIn(
                        confirmed_amount=sched.planned_amount,
                        note="Auto-confirmed fixed recurring rent",
                    ),
                )
                auto_confirmed += 1
                continue
            except Exception:
                logger.warning("auto-confirm failed for schedule %s", sched.id, exc_info=True)

        if (
            contract.owner_id is not None
            and sched.planned_date is not None
            and sched.planned_date <= remind_cutoff
        ):
            try:
                await create_notification(
                    db,
                    user_id=contract.owner_id,
                    category=NotificationCategory.CONTRACT_EXPIRING,
                    title=lambda u, c=contract, s=sched: t(
                        "notification.recurring.bill_due_soon",
                        getattr(u, "preferred_locale", None) or "zh-CN",
                        title=c.title,
                        period=s.billing_period or f"#{s.installment_no}",
                    ),
                    body=f"{contract.contract_number} · {sched.billing_period or ''} · {sched.planned_date.isoformat()}",
                    link_url="/contracts?tab=bills",
                    biz_type=ApprovalBizType.RECURRING_BILL.value,
                    biz_id=sched.id,
                    meta={
                        "kind": "recurring_bill_due",
                        "contract_id": str(contract.id),
                        "billing_period": sched.billing_period or "",
                        "dedupe_day": today.isoformat(),
                    },
                )
                reminded += 1
            except Exception:
                logger.warning("bill due reminder failed for schedule %s", sched.id, exc_info=True)

    await db.commit()
    return {"auto_confirmed": auto_confirmed, "reminded": reminded}
