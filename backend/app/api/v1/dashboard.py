from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import Date, Integer, Numeric, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.roles import ANALYTICS_VIEW_ROLES
from app.core.security import CurrentUser, require_roles
from app.db import get_db
from app.models import (
    ApprovalTask,
    Contract,
    CostCenter,
    Department,
    FulfillmentType,
    Invoice,
    InvoiceStatus,
    PaymentRecord,
    PaymentStatus,
    POStatus,
    PRFulfillmentLink,
    PurchaseOrder,
    PurchaseRequisition,
    Shipment,
    SKUPriceAnomaly,
    Supplier,
    UserRole,
)
from app.services.system_params import system_params

router = APIRouter(
    tags=["dashboard"],
    dependencies=[Depends(require_roles(*ANALYTICS_VIEW_ROLES))],
)

TrendDirection = Literal["up", "down", "flat"]


class TrendOut(BaseModel):
    current: float
    previous: float
    direction: TrendDirection
    delta_pct: str


class DashboardMetricsOut(BaseModel):
    pr_count: TrendOut
    po_count: TrendOut
    po_total_amount: TrendOut
    pending_approvals: TrendOut
    expiring_contracts_30d: int
    price_anomalies_pending: int
    invoices_pending_match: int
    invoices_mismatched: int


class BudgetSummaryItem(BaseModel):
    cost_center_id: str
    code: str
    label_zh: str
    label_en: str
    annual_budget: float | None
    actual_spend: float
    utilization_pct: float


class BudgetSummaryOut(BaseModel):
    items: list[BudgetSummaryItem]
    total_budget: float
    total_spend: float
    total_utilization_pct: float


@dataclass
class _Window:
    start: datetime
    end: datetime


def _compare_windows(compare_to: str) -> tuple[_Window, _Window]:
    now = datetime.now(UTC)
    if compare_to == "last_month":
        current = _Window(
            start=now.replace(day=1, hour=0, minute=0, second=0, microsecond=0),
            end=now,
        )
        prev_start = (current.start - timedelta(days=1)).replace(day=1)
        prev_end = current.start
        previous = _Window(start=prev_start, end=prev_end)
    else:
        current = _Window(start=now - timedelta(days=7), end=now)
        previous = _Window(start=current.start - timedelta(days=7), end=current.start)
    return current, previous


def _make_trend(current: float, previous: float) -> TrendOut:
    if previous == 0 and current == 0:
        direction: TrendDirection = "flat"
        pct = "0%"
    elif previous == 0:
        direction = "up"
        pct = "+100%"
    else:
        delta = (current - previous) / previous * 100
        if abs(delta) < 0.5:
            direction = "flat"
            pct = "0%"
        elif delta > 0:
            direction = "up"
            pct = f"+{delta:.0f}%"
        else:
            direction = "down"
            pct = f"{delta:.0f}%"
    return TrendOut(
        current=float(current), previous=float(previous), direction=direction, delta_pct=pct
    )


def _restricted_roles() -> tuple[str, ...]:
    return (UserRole.REQUESTER.value, UserRole.DEPT_MANAGER.value)


async def _count_in_window(db: AsyncSession, model, start: datetime, end: datetime) -> int:
    stmt = select(func.count(model.id)).where(model.created_at >= start, model.created_at < end)
    return int((await db.execute(stmt)).scalar() or 0)


async def _sum_po_amount_in_window(db: AsyncSession, start: datetime, end: datetime) -> Decimal:
    stmt = select(func.coalesce(func.sum(PurchaseOrder.total_amount), 0)).where(
        PurchaseOrder.created_at >= start, PurchaseOrder.created_at < end
    )
    return Decimal(str((await db.execute(stmt)).scalar() or 0))


async def _count_pending_tasks_in_window(db: AsyncSession, start: datetime, end: datetime) -> int:
    stmt = select(func.count(ApprovalTask.id)).where(
        ApprovalTask.created_at >= start,
        ApprovalTask.created_at < end,
        ApprovalTask.status == "pending",
    )
    return int((await db.execute(stmt)).scalar() or 0)


@router.get("/dashboard/metrics", response_model=DashboardMetricsOut)
async def get_dashboard_metrics(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    compare_to: Annotated[Literal["last_month", "last_week"], Query()] = "last_month",
) -> DashboardMetricsOut:
    current, previous = _compare_windows(compare_to)

    pr_curr = await _count_in_window(db, PurchaseRequisition, current.start, current.end)
    pr_prev = await _count_in_window(db, PurchaseRequisition, previous.start, previous.end)

    po_curr = await _count_in_window(db, PurchaseOrder, current.start, current.end)
    po_prev = await _count_in_window(db, PurchaseOrder, previous.start, previous.end)

    amt_curr = await _sum_po_amount_in_window(db, current.start, current.end)
    amt_prev = await _sum_po_amount_in_window(db, previous.start, previous.end)

    pend_curr = await _count_pending_tasks_in_window(db, current.start, current.end)
    pend_prev = await _count_pending_tasks_in_window(db, previous.start, previous.end)

    now = datetime.now(UTC)
    today = now.date()
    in_30_days = today + timedelta(days=30)
    renewed_parent_ids = select(Contract.parent_contract_id).where(
        Contract.parent_contract_id.is_not(None),
        Contract.status == "active",
    )
    expiring_soon = int(
        (
            await db.execute(
                select(func.count(Contract.id)).where(
                    Contract.status == "active",
                    Contract.expiry_date.isnot(None),
                    Contract.expiry_date >= today,
                    Contract.expiry_date <= in_30_days,
                    Contract.id.notin_(renewed_parent_ids),
                )
            )
        ).scalar()
        or 0
    )

    anomalies_pending = int(
        (
            await db.execute(
                select(func.count(SKUPriceAnomaly.id)).where(
                    SKUPriceAnomaly.status.in_(["new", "pending"])
                )
            )
        ).scalar()
        or 0
    )

    pending_match = int(
        (
            await db.execute(
                select(func.count(Invoice.id)).where(
                    Invoice.status == InvoiceStatus.PENDING_MATCH.value
                )
            )
        ).scalar()
        or 0
    )
    mismatched = int(
        (
            await db.execute(
                select(func.count(Invoice.id)).where(
                    Invoice.status == InvoiceStatus.MISMATCHED.value
                )
            )
        ).scalar()
        or 0
    )

    return DashboardMetricsOut(
        pr_count=_make_trend(pr_curr, pr_prev),
        po_count=_make_trend(po_curr, po_prev),
        po_total_amount=_make_trend(float(amt_curr), float(amt_prev)),
        pending_approvals=_make_trend(pend_curr, pend_prev),
        expiring_contracts_30d=expiring_soon,
        price_anomalies_pending=anomalies_pending,
        invoices_pending_match=pending_match,
        invoices_mismatched=mismatched,
    )


@router.get("/dashboard/budget-summary", response_model=BudgetSummaryOut)
async def get_budget_summary(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> BudgetSummaryOut:
    ccs = (
        (
            await db.execute(
                select(CostCenter)
                .where(
                    CostCenter.is_deleted.is_(False),
                    CostCenter.is_enabled.is_(True),
                )
                .order_by(CostCenter.sort_order)
            )
        )
        .scalars()
        .all()
    )

    items: list[BudgetSummaryItem] = []
    total_budget = 0.0
    total_spend = 0.0

    for cc in ccs:
        budget_start = cc.budget_start_date
        budget_end = cc.budget_end_date
        if budget_start is None:
            budget_start = date(datetime.now(UTC).year, 1, 1)
        if budget_end is None:
            budget_end = date(datetime.now(UTC).year, 12, 31)

        # Fixed ADR 0007 budget double-counting bug:
        # Aggregate confirmed PaymentRecords ONCE (never add PO.amount_paid + PaymentRecord.amount),
        # period-bucketed by COALESCE(payment_date, created_at::date), converted to CNY, and
        # covering both PO-linked spend (via PO->PR.cost_center_id) and PO-free recurring service
        # contracts (via Contract.cost_center_id).
        from app.services.recurring_spend import convert_to_cny

        eff_pay_date = func.coalesce(
            PaymentRecord.payment_date, func.cast(PaymentRecord.created_at, Date)
        )
        pmt_rows = (
            await db.execute(
                select(PaymentRecord.currency, func.coalesce(func.sum(PaymentRecord.amount), 0))
                .where(
                    PaymentRecord.status == PaymentStatus.CONFIRMED.value,
                    eff_pay_date >= budget_start,
                    eff_pay_date <= budget_end,
                    or_(
                        PaymentRecord.po.has(
                            PurchaseOrder.pr.has(PurchaseRequisition.cost_center_id == cc.id)
                        ),
                        (PaymentRecord.po_id.is_(None))
                        & PaymentRecord.contract.has(Contract.cost_center_id == cc.id),
                    ),
                )
                .group_by(PaymentRecord.currency)
            )
        ).all()

        actual_spend_dec = Decimal("0")
        for cur, amt in pmt_rows:
            actual_spend_dec += await convert_to_cny(db, Decimal(str(amt or 0)), cur or "CNY")
        actual_spend = float(round(actual_spend_dec, 2))
        annual_budget = float(cc.annual_budget) if cc.annual_budget is not None else None
        utilization_pct = (
            round((actual_spend / annual_budget * 100), 1)
            if annual_budget and annual_budget > 0
            else 0.0
        )

        items.append(
            BudgetSummaryItem(
                cost_center_id=str(cc.id),
                code=cc.code,
                label_zh=cc.label_zh,
                label_en=cc.label_en,
                annual_budget=annual_budget,
                actual_spend=round(actual_spend, 2),
                utilization_pct=utilization_pct,
            )
        )
        if annual_budget:
            total_budget += annual_budget
        total_spend += actual_spend

    total_utilization_pct = (
        round((total_spend / total_budget * 100), 1) if total_budget > 0 else 0.0
    )

    return BudgetSummaryOut(
        items=items,
        total_budget=round(total_budget, 2),
        total_spend=round(total_spend, 2),
        total_utilization_pct=total_utilization_pct,
    )


class AgingApprovalOut(BaseModel):
    pr_id: str
    pr_number: str
    title: str
    hours_since_submission: float
    is_overdue: bool
    is_approaching: bool


@router.get("/dashboard/aging-approvals", response_model=list[AgingApprovalOut])
async def get_aging_approvals(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[AgingApprovalOut]:
    sla_hours = await system_params.get_int_or(db, "approval.sla_hours", 24)
    sla_alert_enabled = bool(await system_params.get(db, "approval.sla_alert_enabled", True))

    if not sla_alert_enabled:
        return []

    stmt = (
        select(
            PurchaseRequisition.id,
            PurchaseRequisition.pr_number,
            PurchaseRequisition.title,
            PurchaseRequisition.submitted_at,
            func.extract("epoch", func.now() - PurchaseRequisition.submitted_at).label(
                "age_seconds"
            ),
        )
        .where(
            PurchaseRequisition.status == "submitted",
            PurchaseRequisition.submitted_at.isnot(None),
        )
        .order_by(PurchaseRequisition.submitted_at)
    )
    rows = (await db.execute(stmt)).all()

    results: list[AgingApprovalOut] = []
    for row in rows:
        age_seconds = float(row.age_seconds or 0)
        hours = age_seconds / 3600.0
        results.append(
            AgingApprovalOut(
                pr_id=str(row.id),
                pr_number=row.pr_number,
                title=row.title,
                hours_since_submission=round(hours, 1),
                is_overdue=hours > sla_hours,
                is_approaching=not (hours > sla_hours) and hours > sla_hours * 0.5,
            )
        )

    return results


class SpendTrendPoint(BaseModel):
    month: str
    total: float


class DeptConsumptionItem(BaseModel):
    dept: str
    total: float
    pct: float


class SupplierScoreItem(BaseModel):
    supplier: str
    total_shipments: int
    avg_delivery_days: float


class AnalyticsOut(BaseModel):
    trend: list[SpendTrendPoint]
    departments: list[DeptConsumptionItem]
    suppliers: list[SupplierScoreItem]


class InvoiceMatchSummaryOut(BaseModel):
    po_id: str
    po_number: str
    currency: str = "CNY"
    total_amount: float
    amount_invoiced: float
    qty_ordered: float
    qty_received: float
    qty_invoiced: float
    match_status: str


@router.get("/dashboard/invoice-match", response_model=list[InvoiceMatchSummaryOut])
async def invoice_match_summary(
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[InvoiceMatchSummaryOut]:
    from app.models import POItem

    stmt = (
        select(
            PurchaseOrder.id,
            PurchaseOrder.po_number,
            PurchaseOrder.currency,
            PurchaseOrder.total_amount,
            PurchaseOrder.amount_invoiced,
            func.coalesce(func.sum(POItem.qty), 0).label("qty_ordered"),
            func.coalesce(func.sum(POItem.qty_received), 0).label("qty_received"),
            func.coalesce(func.sum(POItem.qty_invoiced), 0).label("qty_invoiced"),
        )
        .join(POItem, PurchaseOrder.id == POItem.po_id)
        .join(PurchaseRequisition, PurchaseOrder.pr_id == PurchaseRequisition.id)
        .where(
            PurchaseOrder.status.in_(
                [
                    POStatus.CONFIRMED.value,
                    POStatus.SHIPPED.value,
                    POStatus.PARTIALLY_RECEIVED.value,
                    POStatus.FULLY_RECEIVED.value,
                ]
            )
        )
        .group_by(
            PurchaseOrder.id,
            PurchaseOrder.po_number,
            PurchaseOrder.currency,
            PurchaseOrder.total_amount,
            PurchaseOrder.amount_invoiced,
            PurchaseOrder.created_at,
        )
        .order_by(PurchaseOrder.created_at.desc())
        .limit(10)
    )
    if user.role in _restricted_roles() and user.department_id is not None:
        stmt = stmt.where(PurchaseRequisition.department_id == user.department_id)
    rows = (await db.execute(stmt)).all()

    results: list[InvoiceMatchSummaryOut] = []
    for row in rows:
        qty_ordered = float(row.qty_ordered)
        qty_received = float(row.qty_received)
        qty_invoiced = float(row.qty_invoiced)

        if qty_invoiced == 0:
            match_status = "unmatched"
        elif qty_invoiced >= qty_ordered:
            match_status = "matched"
        else:
            match_status = "partial"

        results.append(
            InvoiceMatchSummaryOut(
                po_id=str(row.id),
                po_number=row.po_number,
                currency=row.currency or "CNY",
                total_amount=float(row.total_amount),
                amount_invoiced=float(row.amount_invoiced),
                qty_ordered=qty_ordered,
                qty_received=qty_received,
                qty_invoiced=qty_invoiced,
                match_status=match_status,
            )
        )
    return results


class PaymentCalendarItemOut(BaseModel):
    id: str
    po_id: str | None = None
    po_number: str | None
    contract_id: str | None = None
    contract_number: str | None
    currency: str = "CNY"
    installment_no: int
    amount: float
    due_date: date
    status: str


@router.get("/dashboard/payment-calendar", response_model=list[PaymentCalendarItemOut])
async def payment_calendar(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    months: int = 1,
) -> list[PaymentCalendarItemOut]:
    from app.models import Contract, PaymentSchedule, PurchaseOrder

    today = date.today()
    end_date = today + timedelta(days=30 * months)

    stmt = (
        select(
            PaymentSchedule.id,
            PaymentSchedule.po_id,
            PurchaseOrder.po_number,
            PaymentSchedule.contract_id,
            Contract.contract_number,
            func.coalesce(Contract.currency, PurchaseOrder.currency, "CNY").label("currency"),
            PaymentSchedule.installment_no,
            PaymentSchedule.planned_amount,
            PaymentSchedule.planned_date,
            PaymentSchedule.status,
        )
        .outerjoin(PurchaseOrder, PaymentSchedule.po_id == PurchaseOrder.id)
        .outerjoin(Contract, PaymentSchedule.contract_id == Contract.id)
        .where(
            PaymentSchedule.planned_date >= today,
            PaymentSchedule.planned_date <= end_date,
            PaymentSchedule.status != "paid",
        )
        .order_by(PaymentSchedule.planned_date)
    )
    if _user.role in _restricted_roles() and _user.department_id is not None:
        pr_po = aliased(PurchaseRequisition)
        po_via_contract = aliased(PurchaseOrder)
        pr_contract = aliased(PurchaseRequisition)
        stmt = (
            stmt.outerjoin(pr_po, PurchaseOrder.pr_id == pr_po.id)
            .outerjoin(po_via_contract, Contract.po_id == po_via_contract.id)
            .outerjoin(pr_contract, po_via_contract.pr_id == pr_contract.id)
            .where(
                or_(
                    pr_po.department_id == _user.department_id,
                    pr_contract.department_id == _user.department_id,
                )
            )
        )
    rows = (await db.execute(stmt)).all()

    results: list[PaymentCalendarItemOut] = []
    for row in rows:
        results.append(
            PaymentCalendarItemOut(
                id=str(row.id),
                po_id=str(row.po_id) if row.po_id else None,
                po_number=row.po_number,
                contract_id=str(row.contract_id) if row.contract_id else None,
                contract_number=row.contract_number,
                currency=str(row.currency or "CNY"),
                installment_no=row.installment_no,
                amount=float(row.planned_amount),
                due_date=row.planned_date,
                status=row.status,
            )
        )
    return results


@router.get("/dashboard/analytics", response_model=AnalyticsOut)
async def get_analytics(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> AnalyticsOut:
    twelve_months_ago = datetime.now(UTC) - timedelta(days=365)

    trend_stmt = (
        select(
            func.to_char(func.date_trunc("month", PurchaseOrder.created_at), "YYYY-MM").label(
                "month"
            ),
            func.coalesce(func.sum(PurchaseOrder.total_amount), 0).label("total"),
        )
        .join(PurchaseRequisition, PurchaseOrder.pr_id == PurchaseRequisition.id)
        .where(PurchaseOrder.created_at >= twelve_months_ago)
    )
    if _user.role in _restricted_roles() and _user.department_id is not None:
        trend_stmt = trend_stmt.where(PurchaseRequisition.department_id == _user.department_id)
    trend_rows = (await db.execute(trend_stmt.group_by("month").order_by("month"))).all()
    trend = [
        SpendTrendPoint(month=row.month, total=round(float(row.total), 2)) for row in trend_rows
    ]

    dept_stmt = (
        select(
            Department.name_zh.label("dept"),
            func.coalesce(func.sum(PurchaseOrder.total_amount), 0).label("total"),
        )
        .join(PurchaseRequisition, PurchaseOrder.pr_id == PurchaseRequisition.id)
        .join(Department, PurchaseRequisition.department_id == Department.id)
    )
    if _user.role in _restricted_roles() and _user.department_id is not None:
        dept_stmt = dept_stmt.where(PurchaseRequisition.department_id == _user.department_id)
    dept_rows = (
        await db.execute(
            dept_stmt.group_by(Department.id, Department.name_zh)
            .order_by(func.sum(PurchaseOrder.total_amount).desc())
            .limit(10)
        )
    ).all()
    grand_total = sum(float(row.total) for row in dept_rows)
    departments = [
        DeptConsumptionItem(
            dept=row.dept,
            total=round(float(row.total), 2),
            pct=round(float(row.total) / grand_total * 100, 1) if grand_total > 0 else 0.0,
        )
        for row in dept_rows
    ]

    # PostgreSQL: date - date returns integer (days), not interval.
    # Use the integer directly instead of EXTRACT(epoch FROM ...) which fails on integers.
    days_expr = func.cast(Shipment.actual_date - func.cast(PurchaseOrder.created_at, Date), Integer)
    supplier_stmt = (
        select(
            Supplier.name.label("supplier"),
            func.count(Shipment.id).label("total_shipments"),
            func.coalesce(
                func.round(func.avg(days_expr).cast(Numeric), 1),
                0,
            ).label("avg_delivery_days"),
        )
        .join(PurchaseOrder, Shipment.po_id == PurchaseOrder.id)
        .join(Supplier, PurchaseOrder.supplier_id == Supplier.id)
        .join(PurchaseRequisition, PurchaseOrder.pr_id == PurchaseRequisition.id)
        .where(Shipment.actual_date.isnot(None))
    )
    if _user.role in _restricted_roles() and _user.department_id is not None:
        supplier_stmt = supplier_stmt.where(
            PurchaseRequisition.department_id == _user.department_id
        )
    supplier_rows = (
        await db.execute(
            supplier_stmt.group_by(Supplier.id, Supplier.name)
            .order_by(func.avg(days_expr).asc())
            .limit(10)
        )
    ).all()
    suppliers = [
        SupplierScoreItem(
            supplier=row.supplier,
            total_shipments=row.total_shipments,
            avg_delivery_days=float(row.avg_delivery_days),
        )
        for row in supplier_rows
    ]

    return AnalyticsOut(trend=trend, departments=departments, suppliers=suppliers)


class DeviationRateOut(BaseModel):
    total_links: int
    deviated_links: int
    deviation_rate: float
    window_days: int


@router.get("/dashboard/deviation-rate", response_model=DeviationRateOut)
async def get_deviation_rate(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
    window_days: int = Query(30, ge=1, le=365),
) -> DeviationRateOut:
    cutoff = datetime.now(UTC) - timedelta(days=window_days)
    fulfilling_types = (
        FulfillmentType.EQUIVALENT.value,
        FulfillmentType.DOWNGRADED.value,
        FulfillmentType.SUBSTITUTE.value,
    )
    deviation_types = (
        FulfillmentType.DOWNGRADED.value,
        FulfillmentType.SUBSTITUTE.value,
    )

    total = (
        await db.execute(
            select(func.count(PRFulfillmentLink.id)).where(
                PRFulfillmentLink.created_at >= cutoff,
                PRFulfillmentLink.fulfillment_type.in_(fulfilling_types),
            )
        )
    ).scalar() or 0

    deviated = (
        await db.execute(
            select(func.count(PRFulfillmentLink.id)).where(
                PRFulfillmentLink.created_at >= cutoff,
                PRFulfillmentLink.fulfillment_type.in_(deviation_types),
            )
        )
    ).scalar() or 0

    rate = float(deviated) / float(total) if total > 0 else 0.0
    return DeviationRateOut(
        total_links=int(total),
        deviated_links=int(deviated),
        deviation_rate=round(rate, 4),
        window_days=window_days,
    )
