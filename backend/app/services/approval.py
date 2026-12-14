from __future__ import annotations

# pyright: reportAny=false, reportExplicitAny=false, reportUnknownVariableType=false, reportArgumentType=false
import logging
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.money import fmt_amount
from app.i18n import t
from app.models import (
    ApprovalBizType,
    ApprovalInstance,
    ApprovalRule,
    ApprovalTask,
    ApproverDelegation,
    Department,
    NotificationCategory,
    PRIntakeTrack,
    PRStatus,
    PurchaseRequisition,
    User,
    UserRole,
)
from app.services.notifications import create_notification
from app.services.system_params import notification_enabled, system_params

logger = logging.getLogger(__name__)

TASK_STATUS_PENDING = "pending"
TASK_STATUS_WAITING = "waiting"
TASK_STATUS_SKIPPED = "skipped"
INSTANCE_STATUS_PENDING = "pending"

ROLE_STAGE_NAMES = {
    UserRole.DEPT_MANAGER.value: "部门负责人审批 / Department Manager",
    UserRole.PROCUREMENT_MGR.value: "采购经理审批 / Procurement Manager",
    UserRole.ADMIN.value: "管理员审批 / Administrator",
    UserRole.FINANCE_AUDITOR.value: "财务审核 / Finance Auditor",
    UserRole.IT_BUYER.value: "IT采购审批 / IT Buyer",
}


def _as_decimal(v: Decimal | int | float | str) -> Decimal:
    return v if isinstance(v, Decimal) else Decimal(str(v))


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _normalize_stage(stage: Mapping[str, object]) -> dict[str, str | int]:
    order_raw = stage.get("order")
    if not isinstance(order_raw, int):
        order = int(str(order_raw or 0))
    else:
        order = order_raw
    approver_role = str(stage.get("approver_role") or "").strip()
    if not approver_role:
        raise HTTPException(500, "approval.rule_invalid_stage")
    stage_name = str(stage.get("stage_name") or "").strip() or ROLE_STAGE_NAMES.get(
        approver_role,
        approver_role,
    )
    out: dict[str, str | int] = {
        "order": order,
        "approver_role": approver_role,
        "stage_name": stage_name,
    }
    raw_uid = stage.get("approver_user_id")
    if raw_uid is not None and str(raw_uid).strip():
        out["approver_user_id"] = str(raw_uid).strip()
    return out


def _sort_stages(stages: Sequence[Mapping[str, object]]) -> list[dict[str, str | int]]:
    normalized = [_normalize_stage(stage) for stage in stages]
    normalized.sort(key=lambda item: (item["order"], item["stage_name"]))
    return normalized


async def _resolve_dept_managers_with_fallback(
    db: AsyncSession,
    company_id: UUID,
    department_id: UUID,
    chain_lookup_enabled: bool,
) -> list[User]:
    visited: set[UUID] = set()
    current_dept_id: UUID | None = department_id
    while current_dept_id is not None and current_dept_id not in visited:
        visited.add(current_dept_id)
        stmt = select(User).where(
            User.company_id == company_id,
            User.role == UserRole.DEPT_MANAGER.value,
            User.is_active.is_(True),
            User.department_id == current_dept_id,
        )
        users = list((await db.execute(stmt)).scalars().all())
        if users:
            return users
        if not chain_lookup_enabled:
            return []
        dept = await db.get(Department, current_dept_id)
        if dept is None:
            break
        current_dept_id = dept.parent_id
    return []


async def _resolve_user_for_role(
    db: AsyncSession,
    company_id: UUID,
    target_department_id: UUID | None,
    approver_role: str,
    chain_lookup_enabled: bool = True,
) -> list[User]:
    if approver_role == UserRole.DEPT_MANAGER.value:
        if target_department_id is not None:
            users = await _resolve_dept_managers_with_fallback(
                db,
                company_id,
                target_department_id,
                chain_lookup_enabled,
            )
            if users:
                return users
        # Never broadcast to every dept_manager across the company when department_id is None;
        # fall through to same-company admin fallback instead.
    else:
        stmt = select(User).where(
            User.company_id == company_id,
            User.role == approver_role,
            User.is_active.is_(True),
        )
        users = list((await db.execute(stmt)).scalars().all())
        if users:
            return users

    same_company_admins = list(
        (
            await db.execute(
                select(User).where(
                    User.company_id == company_id,
                    User.role == UserRole.ADMIN.value,
                    User.is_active.is_(True),
                )
            )
        )
        .scalars()
        .all()
    )
    if same_company_admins:
        return same_company_admins
    admin_stmt = select(User).where(
        User.role == UserRole.ADMIN.value,
        User.is_active.is_(True),
    )
    admins = list((await db.execute(admin_stmt)).scalars().all())
    if admins:
        return admins

    raise HTTPException(500, "no_approver_found")


async def _resolve_active_delegation(
    db: AsyncSession,
    approver: User,
) -> ApproverDelegation | None:
    now = _utcnow()
    stmt = (
        select(ApproverDelegation)
        .where(
            ApproverDelegation.from_user_id == approver.id,
            ApproverDelegation.is_active.is_(True),
            ApproverDelegation.revoked_at.is_(None),
            ApproverDelegation.starts_at <= now,
            ApproverDelegation.ends_at > now,
        )
        .order_by(ApproverDelegation.starts_at.desc(), ApproverDelegation.created_at.desc())
    )
    candidates = list((await db.execute(stmt)).scalars().all())
    for delegation in candidates:
        delegate = await db.get(User, delegation.to_user_id)
        if delegate and delegate.is_active:
            return delegation
    return None


async def _resolve_stage_assignment(
    db: AsyncSession,
    company_id: UUID,
    target_department_id: UUID | None,
    approver_role: str,
    chain_lookup_enabled: bool = True,
    approver_user_id: UUID | str | None = None,
) -> list[tuple[User, dict[str, object]]]:
    candidates: list[User] = []
    if approver_user_id:
        try:
            uid = (
                approver_user_id
                if isinstance(approver_user_id, UUID)
                else UUID(str(approver_user_id))
            )
            specific_user = await db.get(User, uid)
            if specific_user is not None and specific_user.is_active:
                candidates = [specific_user]
        except ValueError:
            pass
    if not candidates:
        candidates = await _resolve_user_for_role(
            db,
            company_id,
            target_department_id,
            approver_role,
            chain_lookup_enabled,
        )
    assignments: list[tuple[User, dict[str, object]]] = []
    for candidate in candidates:
        delegation = await _resolve_active_delegation(db, candidate)
        if delegation is None:
            assignments.append((candidate, {}))
            continue
        delegate = await db.get(User, delegation.to_user_id)
        if delegate is None or not delegate.is_active:
            assignments.append((candidate, {}))
            continue
        assignments.append(
            (
                delegate,
                {
                    "delegation": {
                        "delegation_id": str(delegation.id),
                        "from_user_id": str(candidate.id),
                        "to_user_id": str(delegate.id),
                        "reason": delegation.reason,
                        "starts_at": delegation.starts_at.isoformat(),
                        "ends_at": delegation.ends_at.isoformat(),
                    }
                },
            )
        )
    seen_ids: set[UUID] = set()
    deduped: list[tuple[User, dict[str, object]]] = []
    for user, meta in assignments:
        if user.id not in seen_ids:
            seen_ids.add(user.id)
            deduped.append((user, meta))
    return deduped


async def _match_rule(
    db: AsyncSession,
    biz_type: str,
    amount: Decimal,
    department_id: UUID | None = None,
    cost_center_id: UUID | None = None,
) -> ApprovalRule | None:
    stmt = (
        select(ApprovalRule)
        .where(
            ApprovalRule.biz_type == biz_type,
            ApprovalRule.is_active.is_(True),
            or_(ApprovalRule.amount_min.is_(None), ApprovalRule.amount_min <= amount),
            or_(ApprovalRule.amount_max.is_(None), ApprovalRule.amount_max > amount),
        )
        .order_by(ApprovalRule.priority.asc(), ApprovalRule.created_at.asc())
    )
    candidates = list((await db.execute(stmt)).scalars().all())
    for rule in candidates:
        if not _rule_filter_matches(rule.department_ids, department_id):
            continue
        if not _rule_filter_matches(rule.cost_center_ids, cost_center_id):
            continue
        return rule
    return None


def _rule_filter_matches(allowed: object, value: UUID | None) -> bool:
    if allowed is None:
        return True
    if not isinstance(allowed, list):
        return True
    if not allowed:
        return True
    if value is None:
        return False
    target = str(value)
    for item in allowed:
        if isinstance(item, str) and item == target:
            return True
    return False


def _legacy_stage_name(role: str) -> str:
    return ROLE_STAGE_NAMES.get(role, "管理员审批 / Administrator")


def _user_locale(user: User | None) -> str:
    return user.preferred_locale if user and user.preferred_locale else "zh-CN"


def _notification_meta(
    instance: ApprovalInstance,
    task: ApprovalTask,
    *,
    pr: PurchaseRequisition | None = None,
    department: Department | None = None,
    waiting_hours: float | None = None,
    sla_hours: int | None = None,
) -> dict[str, object]:
    submitter = getattr(instance, "submitter", None)
    items = list(pr.items) if pr is not None and pr.items else []
    currency = getattr(pr, "currency", None) or "CNY"
    item_summaries: list[dict[str, object]] = []
    for item in items[:5]:
        qty_val = float(item.qty or 0)
        qty_str = str(int(qty_val)) if qty_val.is_integer() else f"{qty_val:g}"
        item_summaries.append(
            {
                "name": str(item.item_name or ""),
                "spec": str(item.specification or ""),
                "qty": f"{qty_str} {item.uom or 'EA'}".strip(),
                "amount": fmt_amount(item.amount, currency),
            }
        )

    cost_center_obj = getattr(pr, "cost_center", None) if pr is not None else None
    cost_center_name = ""
    if cost_center_obj is not None:
        code = getattr(cost_center_obj, "code", "") or ""
        name = getattr(cost_center_obj, "name", "") or ""
        cost_center_name = f"{code} {name}".strip() if code and name else (name or code)

    required_date_val = getattr(pr, "required_date", None) if pr is not None else None
    if required_date_val is None and pr is not None:
        required_date_val = getattr(pr, "expected_delivery_date", None)

    from sqlalchemy import inspect as sa_inspect

    prior_approvals: list[str] = []
    try:
        tasks_loaded = "tasks" not in sa_inspect(instance).unloaded
    except Exception:
        tasks_loaded = True
    if tasks_loaded:
        for prev_task in getattr(instance, "tasks", None) or []:
            if prev_task.stage_order < task.stage_order and prev_task.status == "approved":
                assignee_obj = getattr(prev_task, "assignee", None)
                who = getattr(assignee_obj, "display_name", "") or prev_task.stage_name or ""
                if who:
                    prior_approvals.append(who)

    meta: dict[str, object] = {
        "kind": "task",
        "task_id": str(task.id),
        "pr_no": str(instance.biz_number or ""),
        "pr_title": str(instance.title or ""),
        "biz_id": str(instance.biz_id),
        "amount": str(instance.amount) if instance.amount is not None else None,
        "currency": currency,
        "applicant": getattr(submitter, "display_name", "") or "",
        "department": department.name_zh if department is not None else "",
        "department_en": (department.name_en if department is not None else "") or "",
        "cost_center": cost_center_name,
        "required_date": required_date_val.isoformat() if required_date_val is not None else "",
        "business_reason": str(getattr(pr, "business_reason", "") or ""),
        "items": item_summaries,
        "line_count": len(items),
        "item_count": int(sum(float(item.qty or 0) for item in items)) if items else 0,
        "waiting_hours": round(waiting_hours, 1) if waiting_hours is not None else None,
        "sla_hours": sla_hours,
        "approval_instance_id": str(instance.id),
        "stage_name": task.stage_name,
        "stage_order": task.stage_order,
        "total_stages": instance.total_stages,
        "prior_approvals": prior_approvals,
    }
    delegation = task.meta.get("delegation")
    if delegation:
        meta["delegation"] = delegation
    return meta


async def _send_assignment_notification(
    db: AsyncSession,
    instance: ApprovalInstance,
    task: ApprovalTask,
) -> None:
    try:
        if not await notification_enabled(db, "approval"):
            return

        pr: PurchaseRequisition | None = None
        recurring_contract = None
        if instance.biz_type in ("pr", "purchase_requisition") and instance.biz_id is not None:
            pr = (
                (
                    await db.execute(
                        select(PurchaseRequisition)
                        .where(PurchaseRequisition.id == instance.biz_id)
                        .options(
                            selectinload(PurchaseRequisition.items),
                            selectinload(PurchaseRequisition.cost_center),
                        )
                    )
                )
                .scalars()
                .first()
            )
        elif (
            instance.biz_type == ApprovalBizType.RECURRING_BILL.value
            and instance.biz_id is not None
        ):
            from app.models import Contract, PaymentSchedule

            sched = await db.get(PaymentSchedule, instance.biz_id)
            if sched is not None and sched.contract_id is not None:
                recurring_contract = await db.get(Contract, sched.contract_id)

        department: Department | None = None
        dept_id = (
            pr.department_id
            if pr is not None
            else (recurring_contract.department_id if recurring_contract is not None else None)
        )
        if dept_id is not None:
            department = await db.get(Department, dept_id)

        waiting_hours: float | None = None
        created_at = getattr(task, "created_at", None)
        if created_at is not None:
            if created_at.tzinfo is None:
                created_at = created_at.replace(tzinfo=UTC)
            waiting_hours = max(0.0, (datetime.now(UTC) - created_at).total_seconds() / 3600)
        sla_hours = await system_params.get_int_or(db, "approval.sla_hours", 24)

        currency = (
            getattr(pr, "currency", None) or getattr(recurring_contract, "currency", None) or "CNY"
        )
        amount_text = fmt_amount(instance.amount, currency)

        _ = await create_notification(
            db,
            user_id=task.assignee_id,
            category=NotificationCategory.APPROVAL,
            title=lambda current_user: t(
                "notification.approval.new_task",
                _user_locale(current_user),
                title=instance.title,
            ),
            body=lambda current_user: t(
                "notification.approval.new_task_body",
                _user_locale(current_user),
                pr_number=str(instance.biz_number or ""),
                title=instance.title or "",
                amount=amount_text,
                stage=task.stage_name or "",
                submitter=getattr(getattr(instance, "submitter", None), "display_name", "") or "",
            ),
            link_url=f"/approvals?task={task.id}",
            biz_type="approval_task",
            biz_id=task.id,
            meta=_notification_meta(
                instance,
                task,
                pr=pr,
                department=department,
                waiting_hours=waiting_hours,
                sla_hours=sla_hours,
            ),
        )
    except Exception:
        logger.warning("failed to create approval assignment notification", exc_info=True)


async def _resolve_routing_context(
    db: AsyncSession,
    submitter: User,
    requester_id: UUID | None,
    department_id: UUID | None,
    company_id: UUID | None = None,
) -> tuple[UUID, UUID | None]:
    resolved_company_id = company_id
    if resolved_company_id is None:
        if requester_id is not None and requester_id != submitter.id:
            requester = await db.get(User, requester_id)
            if requester is not None:
                resolved_company_id = requester.company_id
                if department_id is None:
                    return resolved_company_id, requester.department_id
        if resolved_company_id is None:
            resolved_company_id = submitter.company_id
    if department_id is not None:
        return resolved_company_id, department_id
    if requester_id is not None and requester_id != submitter.id:
        requester = await db.get(User, requester_id)
        if requester is not None:
            return resolved_company_id, requester.department_id
    return resolved_company_id, submitter.department_id


async def _read_chain_lookup_flag(db: AsyncSession) -> bool:
    return await system_params.get_bool_or(db, "approval.dept_manager_chain_lookup", True)


async def _read_allow_preferred_flag(db: AsyncSession) -> bool:
    return await system_params.get_bool_or(db, "approval.allow_submitter_preferred_approver", True)


async def create_instance_for_pr(
    db: AsyncSession,
    submitter: User,
    biz_type: str,
    biz_id: UUID,
    biz_number: str,
    title: str,
    amount: Decimal,
    requester_id: UUID | None = None,
    department_id: UUID | None = None,
    cost_center_id: UUID | None = None,
    preferred_first_approver_id: UUID | None = None,
    company_id: UUID | None = None,
) -> ApprovalInstance:
    resolved_amount = _as_decimal(amount)
    resolved_company_id, target_department_id = await _resolve_routing_context(
        db, submitter, requester_id, department_id, company_id=company_id
    )
    company_id = resolved_company_id
    rule = await _match_rule(db, biz_type, resolved_amount, target_department_id, cost_center_id)
    chain_lookup_enabled = await _read_chain_lookup_flag(db)

    if rule is None:
        approval_threshold = await system_params.get_int(db, "approval.amount_threshold_cny")
        fallback_role = (
            UserRole.PROCUREMENT_MGR.value
            if resolved_amount >= Decimal(str(approval_threshold))
            else UserRole.DEPT_MANAGER.value
        )
        stages = [
            {
                "order": 1,
                "approver_role": fallback_role,
                "stage_name": _legacy_stage_name(fallback_role),
                "legacy": True,
            }
        ]
        matched_rule_id: str | None = None
    else:
        stages = _sort_stages(rule.stages)
        matched_rule_id = str(rule.id)

    first_stage_order = stages[0]["order"]

    instance = ApprovalInstance(
        biz_type=biz_type,
        biz_id=biz_id,
        biz_number=biz_number,
        title=title,
        status=INSTANCE_STATUS_PENDING,
        current_stage=first_stage_order,
        total_stages=len(stages),
        submitter_id=submitter.id,
        company_id=company_id,
        amount=resolved_amount,
        submitted_at=_utcnow(),
    )
    db.add(instance)
    await db.flush()

    allow_preferred = await _read_allow_preferred_flag(db)
    preferred_id = preferred_first_approver_id if allow_preferred else None

    first_pending_tasks: list[ApprovalTask] = []
    for index, stage in enumerate(stages, start=1):
        stage_role = str(stage["approver_role"])
        assignees = await _resolve_stage_assignment(
            db,
            company_id,
            target_department_id,
            stage_role,
            chain_lookup_enabled,
            approver_user_id=stage.get("approver_user_id"),
        )
        if index == 1 and preferred_id is not None:
            assignees = _apply_preferred_first_approver(assignees, preferred_id)
        if biz_type == ApprovalBizType.RECURRING_BILL.value:
            # Hard SoD: the person who confirmed an over-budget recurring bill cannot approve it.
            filtered = [(u, m) for u, m in assignees if u.id != submitter.id]
            if not filtered:
                esc_rows = (
                    (
                        await db.execute(
                            select(User).where(
                                User.role.in_(
                                    [UserRole.ADMIN.value, UserRole.PROCUREMENT_MGR.value]
                                ),
                                User.is_active.is_(True),
                                User.id != submitter.id,
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                # Prefer admins first when escalating from a procurement_mgr submitter
                esc_rows.sort(key=lambda u: 0 if u.role == UserRole.ADMIN.value else 1)
                if esc_rows:
                    filtered = [(u, {"sod_escalated": True}) for u in esc_rows[:1]]
            if filtered:
                assignees = filtered
        stage_order = stage["order"]
        for approver, delegation_meta in assignees:
            meta = {
                **delegation_meta,
                "original_approver_role": stage_role,
            }
            if matched_rule_id is not None:
                meta["approval_rule_id"] = matched_rule_id
            if index == 1 and preferred_id is not None and approver.id == preferred_id:
                meta["preferred_by_submitter"] = True
            task = ApprovalTask(
                instance_id=instance.id,
                stage_order=stage_order,
                stage_name=str(stage["stage_name"]),
                assignee_id=approver.id,
                assignee_role=stage_role,
                status=TASK_STATUS_PENDING if index == 1 else TASK_STATUS_WAITING,
                meta=meta,
            )
            db.add(task)
            if index == 1:
                first_pending_tasks.append(task)

    await db.flush()
    for task in first_pending_tasks:
        await _send_assignment_notification(db, instance, task)
    return instance


def _apply_preferred_first_approver(
    assignees: list[tuple[User, dict[str, object]]],
    preferred_id: UUID,
) -> list[tuple[User, dict[str, object]]]:
    for user, meta in assignees:
        if user.id == preferred_id:
            return [(user, meta)]
    return assignees


async def validate_preferred_approver_or_raise(
    db: AsyncSession,
    submitter: User,
    biz_type: str,
    amount: Decimal,
    preferred_first_approver_id: UUID,
    requester_id: UUID | None = None,
    department_id: UUID | None = None,
    cost_center_id: UUID | None = None,
    company_id: UUID | None = None,
) -> None:
    if not await _read_allow_preferred_flag(db):
        raise HTTPException(
            status_code=422,
            detail={
                "error": "approval.preferred_approver_disabled",
                "candidates": [],
            },
        )
    resolved_amount = _as_decimal(amount)
    resolved_company_id, target_department_id = await _resolve_routing_context(
        db, submitter, requester_id, department_id, company_id=company_id
    )
    company_id = resolved_company_id
    rule = await _match_rule(db, biz_type, resolved_amount, target_department_id, cost_center_id)
    chain_lookup_enabled = await _read_chain_lookup_flag(db)

    first_user_id: object = None
    if rule is None:
        approval_threshold = await system_params.get_int(db, "approval.amount_threshold_cny")
        first_role = (
            UserRole.PROCUREMENT_MGR.value
            if resolved_amount >= Decimal(str(approval_threshold))
            else UserRole.DEPT_MANAGER.value
        )
    else:
        sorted_stages = _sort_stages(rule.stages)
        first_role = str(sorted_stages[0]["approver_role"])
        first_user_id = sorted_stages[0].get("approver_user_id")

    candidates = await _resolve_stage_assignment(
        db,
        company_id,
        target_department_id,
        first_role,
        chain_lookup_enabled,
        approver_user_id=first_user_id if isinstance(first_user_id, (UUID, str)) else None,
    )
    candidate_ids = {user.id for user, _meta in candidates}
    if preferred_first_approver_id not in candidate_ids:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "approval.preferred_approver_not_in_candidates",
                "candidates": [
                    {
                        "user_id": str(user.id),
                        "display_name": user.display_name,
                        "role": user.role,
                    }
                    for user, _meta in candidates
                ],
            },
        )


async def preview_for_pr(
    db: AsyncSession,
    submitter: User,
    biz_type: str,
    amount: Decimal,
    requester_id: UUID | None = None,
    department_id: UUID | None = None,
    cost_center_id: UUID | None = None,
    company_id: UUID | None = None,
) -> dict[str, object]:
    resolved_amount = _as_decimal(amount)
    resolved_company_id, target_department_id = await _resolve_routing_context(
        db, submitter, requester_id, department_id, company_id=company_id
    )
    company_id = resolved_company_id
    rule = await _match_rule(db, biz_type, resolved_amount, target_department_id, cost_center_id)
    chain_lookup_enabled = await _read_chain_lookup_flag(db)

    if rule is None:
        approval_threshold = await system_params.get_int(db, "approval.amount_threshold_cny")
        fallback_role = (
            UserRole.PROCUREMENT_MGR.value
            if resolved_amount >= Decimal(str(approval_threshold))
            else UserRole.DEPT_MANAGER.value
        )
        stages_dsl = [
            {
                "order": 1,
                "approver_role": fallback_role,
                "stage_name": _legacy_stage_name(fallback_role),
            }
        ]
        is_legacy = True
        matched_rule_id: UUID | None = None
        matched_rule_name: str | None = None
    else:
        stages_dsl = _sort_stages(rule.stages)
        is_legacy = False
        matched_rule_id = rule.id
        matched_rule_name = rule.name

    preview_stages: list[dict[str, object]] = []
    for stage in stages_dsl:
        stage_role = str(stage["approver_role"])
        stage_user_id = stage.get("approver_user_id")
        assignees = await _resolve_stage_assignment(
            db,
            company_id,
            target_department_id,
            stage_role,
            chain_lookup_enabled,
            approver_user_id=stage_user_id if isinstance(stage_user_id, (UUID, str)) else None,
        )
        fallback_to_admin = bool(
            assignees
            and all(user.role == UserRole.ADMIN.value for user, _ in assignees)
            and stage_role != UserRole.ADMIN.value
        )
        candidates_payload: list[dict[str, object]] = []
        for user, meta in assignees:
            delegation_meta = meta.get("delegation") if isinstance(meta, dict) else None
            via_delegation_from: UUID | None = None
            if isinstance(delegation_meta, dict):
                from_id = delegation_meta.get("from_user_id")
                if isinstance(from_id, str):
                    try:
                        via_delegation_from = UUID(from_id)
                    except ValueError:
                        via_delegation_from = None
            candidates_payload.append(
                {
                    "user_id": user.id,
                    "display_name": user.display_name,
                    "role": user.role,
                    "department_id": user.department_id,
                    "via_delegation_from": via_delegation_from,
                }
            )
        preview_stages.append(
            {
                "order": int(stage["order"]),
                "stage_name": str(stage["stage_name"]),
                "approver_role": stage_role,
                "candidates": candidates_payload,
                "fallback_to_admin": fallback_to_admin,
            }
        )

    return {
        "biz_type": biz_type,
        "amount": resolved_amount,
        "matched_rule_id": matched_rule_id,
        "matched_rule_name": matched_rule_name,
        "is_legacy_fallback": is_legacy,
        "stages": preview_stages,
    }


async def list_pending_tasks_for_user(db: AsyncSession, user: User) -> list[ApprovalTask]:
    if user.role == UserRole.ADMIN.value:
        stmt = (
            select(ApprovalTask)
            .where(ApprovalTask.status == TASK_STATUS_PENDING)
            .options(selectinload(ApprovalTask.instance).selectinload(ApprovalInstance.submitter))
            .order_by(ApprovalTask.assigned_at.desc())
        )
    else:
        stmt = (
            select(ApprovalTask)
            .where(ApprovalTask.assignee_id == user.id, ApprovalTask.status == TASK_STATUS_PENDING)
            .options(selectinload(ApprovalTask.instance).selectinload(ApprovalInstance.submitter))
            .order_by(ApprovalTask.assigned_at.desc())
        )
    return list((await db.execute(stmt)).scalars().all())


async def find_task_for_user(
    db: AsyncSession, instance_id: UUID, user: User
) -> ApprovalTask | None:
    stmt = select(ApprovalTask).where(
        ApprovalTask.instance_id == instance_id,
        ApprovalTask.status == TASK_STATUS_PENDING,
    )
    tasks = list((await db.execute(stmt)).scalars().all())
    for task in tasks:
        if task.assignee_id == user.id:
            return task
    if user.role == UserRole.ADMIN.value and tasks:
        return tasks[0]
    return None


async def _load_instance_with_tasks(db: AsyncSession, instance_id: UUID) -> ApprovalInstance:
    stmt = (
        select(ApprovalInstance)
        .where(ApprovalInstance.id == instance_id)
        .options(selectinload(ApprovalInstance.tasks))
    )
    instance = (await db.execute(stmt)).scalar_one()
    instance.tasks.sort(key=lambda item: item.stage_order)
    return instance


async def _advance_next_task(db: AsyncSession, instance: ApprovalInstance) -> bool:
    next_stage_order: int | None = None
    for task in instance.tasks:
        if task.status == TASK_STATUS_WAITING:
            if next_stage_order is None or task.stage_order < next_stage_order:
                next_stage_order = task.stage_order
    if next_stage_order is None:
        return False
    for task in instance.tasks:
        if task.stage_order == next_stage_order and task.status == TASK_STATUS_WAITING:
            task.status = TASK_STATUS_PENDING
            await _send_assignment_notification(db, instance, task)
    instance.current_stage = next_stage_order
    await db.flush()
    return True


def _build_pr_notification_body(
    pr: PurchaseRequisition | None,
    comment: str | None,
    decision_label_key: str,
    locale: str,
) -> str:
    lines: list[str] = []
    if comment:
        lines.append(comment)
        lines.append("")
    if pr is not None:
        lines.append(f"**{t('notification.label.pr', locale)}**: {pr.pr_number}")
        lines.append(f"**{t('notification.label.title', locale)}**: {pr.title}")
        items_count = len(pr.items) if pr.items else 0
        lines.append(f"**{t('notification.label.items', locale)}**: {items_count}")
        lines.append(
            f"**{t('notification.label.amount', locale)}**: "
            f"{fmt_amount(pr.total_amount, getattr(pr, 'currency', 'CNY'))}"
        )
    lines.append(f"**{t('notification.label.status', locale)}**: {t(decision_label_key, locale)}")
    return "\n".join(lines)


async def act_on_task(
    db: AsyncSession,
    user: User,
    instance_id: UUID,
    action: str,
    comment: str | None,
    *,
    return_target: str = "requester",
) -> ApprovalInstance:
    if action not in {"approve", "reject", "return"}:
        raise HTTPException(422, "invalid_action")
    if return_target not in {"requester", "procurement"}:
        raise HTTPException(422, "invalid_return_target")
    task = await find_task_for_user(db, instance_id, user)
    if task is None:
        raise HTTPException(403, "no_pending_task_for_you")

    instance = await _load_instance_with_tasks(db, instance_id)

    pr: PurchaseRequisition | None = None
    recurring_contract = None
    if instance.biz_type == ApprovalBizType.PURCHASE_REQUISITION.value:
        pr = (
            (
                await db.execute(
                    select(PurchaseRequisition)
                    .where(PurchaseRequisition.id == instance.biz_id)
                    .options(selectinload(PurchaseRequisition.items))
                )
            )
            .scalars()
            .first()
        )
        if (
            action == "return"
            and return_target == "procurement"
            and (
                pr is None
                or (
                    pr.intake_track != PRIntakeTrack.EMPLOYEE.value
                    and pr.procurement_reviewed_by_id is None
                )
            )
        ):
            raise HTTPException(422, "pr.return_to_procurement_not_applicable")
    elif instance.biz_type == ApprovalBizType.RECURRING_BILL.value:
        if instance.submitter_id == user.id:
            raise HTTPException(403, "approval.cannot_self_approve")
        if action == "return" and return_target == "procurement":
            raise HTTPException(422, "recurring_bill.return_to_procurement_not_applicable")
        from app.models import Contract, PaymentSchedule

        sched = await db.get(PaymentSchedule, instance.biz_id)
        if sched is not None and sched.contract_id is not None:
            recurring_contract = await db.get(Contract, sched.contract_id)

    now = _utcnow()
    task.action = action
    task.status = (
        "approved" if action == "approve" else "rejected" if action == "reject" else "returned"
    )
    task.comment = comment
    task.acted_at = now

    if action == "approve":
        for sibling in instance.tasks:
            if (
                sibling.id != task.id
                and sibling.stage_order == task.stage_order
                and sibling.status == TASK_STATUS_PENDING
            ):
                sibling.status = TASK_STATUS_SKIPPED
                sibling.comment = "auto-skipped: peer approved"
        advanced = await _advance_next_task(db, instance)
        if advanced:
            instance.status = INSTANCE_STATUS_PENDING
            instance.completed_at = None
        else:
            instance.status = "approved"
            instance.current_stage = instance.total_stages
            instance.completed_at = now
    elif action == "reject":
        instance.status = "rejected"
        instance.completed_at = now
        for other_task in instance.tasks:
            if other_task.id != task.id and other_task.status in (
                TASK_STATUS_WAITING,
                TASK_STATUS_PENDING,
            ):
                other_task.status = TASK_STATUS_SKIPPED
    else:
        instance.status = "returned"
        instance.completed_at = now
        for other_task in instance.tasks:
            if other_task.id != task.id and other_task.status in (
                TASK_STATUS_WAITING,
                TASK_STATUS_PENDING,
            ):
                other_task.status = TASK_STATUS_SKIPPED

    await db.flush()
    if instance.status in {"approved", "rejected", "returned"}:
        try:
            if await notification_enabled(db, "approval"):
                if instance.status == "returned" and return_target == "procurement":
                    # Directed return to procurement: notify procurement reviewers instead of
                    # confusing the employee with an "action required" return notice.
                    recipient_ids: set[UUID] = set()
                    if pr is not None and pr.procurement_reviewed_by_id is not None:
                        recipient_ids.add(pr.procurement_reviewed_by_id)
                    proc_users = (
                        (
                            await db.execute(
                                select(User.id).where(
                                    User.role.in_(
                                        (UserRole.IT_BUYER.value, UserRole.PROCUREMENT_MGR.value)
                                    ),
                                    User.is_active.is_(True),
                                )
                            )
                        )
                        .scalars()
                        .all()
                    )
                    recipient_ids.update(proc_users)
                    for uid in recipient_ids:
                        _ = await create_notification(
                            db,
                            user_id=uid,
                            category=NotificationCategory.TRIAGE,
                            title=lambda recip: t(
                                "notification.triage.returned_to_procurement",
                                _user_locale(recip),
                                title=instance.title,
                            ),
                            body=lambda recip: _build_pr_notification_body(
                                pr=pr,
                                comment=comment,
                                decision_label_key="notification.approval.result_returned",
                                locale=_user_locale(recip),
                            ),
                            link_url=f"/purchase-requisitions/{instance.biz_id}",
                            biz_type=instance.biz_type,
                            biz_id=instance.biz_id,
                            meta={
                                "kind": "triage_return",
                                "return_target": "procurement",
                                "approval_instance_id": str(instance.id),
                                "pr_no": str(instance.biz_number or ""),
                                "pr_title": str(instance.title or ""),
                                "decider": getattr(user, "display_name", "") or "",
                                "comment": comment or "",
                            },
                        )
                else:
                    _ = await create_notification(
                        db,
                        user_id=instance.submitter_id,
                        category=NotificationCategory.APPROVAL,
                        title=lambda submitter: t(
                            "notification.approval.approved"
                            if instance.status == "approved"
                            else "notification.approval.rejected"
                            if instance.status == "rejected"
                            else "notification.approval.returned",
                            _user_locale(submitter),
                            title=instance.title,
                        ),
                        body=lambda submitter: _build_pr_notification_body(
                            pr=pr,
                            comment=comment,
                            decision_label_key=f"notification.approval.result_{instance.status}",
                            locale=_user_locale(submitter),
                        ),
                        link_url=(
                            f"/contracts/{recurring_contract.id}"
                            if recurring_contract is not None
                            else f"/purchase-requisitions/{instance.biz_id}"
                        ),
                        biz_type=instance.biz_type,
                        biz_id=instance.biz_id,
                        meta={
                            "kind": "decision",
                            "approval_instance_id": str(instance.id),
                            "action": action,
                            "result": instance.status,
                            "pr_no": str(instance.biz_number or ""),
                            "pr_title": str(instance.title or ""),
                            "decider": getattr(user, "display_name", "") or "",
                            "comment": comment or "",
                            "amount": str(instance.amount) if instance.amount is not None else None,
                            "currency": (
                                getattr(pr, "currency", None)
                                or getattr(recurring_contract, "currency", None)
                                or "CNY"
                            ),
                            "current_stage": instance.current_stage,
                            "total_stages": instance.total_stages,
                        },
                    )
        except Exception:
            logger.warning("failed to create approval decision notification", exc_info=True)

    # Carry the decision into the business object.
    if instance.status in {"approved", "rejected", "returned"}:
        await _sync_business_status(
            db, instance, user, comment=comment, return_target=return_target
        )

    return instance


async def cancel_pending_instances_for_biz(
    db: AsyncSession, biz_type: str, biz_id: UUID, reason: str = "withdrawn"
) -> None:
    """Cancel any pending approval instances & skip remaining tasks for *biz_id*."""
    stmt = (
        select(ApprovalInstance)
        .where(
            ApprovalInstance.biz_type == biz_type,
            ApprovalInstance.biz_id == biz_id,
            ApprovalInstance.status == INSTANCE_STATUS_PENDING,
        )
        .options(selectinload(ApprovalInstance.tasks))
    )
    instances = list((await db.execute(stmt)).scalars().all())
    now = _utcnow()
    for inst in instances:
        inst.status = "cancelled"
        inst.completed_at = now
        for tsk in inst.tasks:
            if tsk.status in (TASK_STATUS_PENDING, TASK_STATUS_WAITING):
                tsk.status = TASK_STATUS_SKIPPED
                tsk.comment = reason


async def _sync_recurring_bill_status(
    db: AsyncSession,
    instance: ApprovalInstance,
    actor: User,
    *,
    comment: str | None,
) -> None:
    """TOCTOU-safe status sync for recurring_bill exception approvals (ADR 0007)."""
    from app.models import AuditLog, BillExceptionStatus, PaymentSchedule

    sched = (
        await db.execute(
            select(PaymentSchedule).where(PaymentSchedule.id == instance.biz_id).with_for_update()
        )
    ).scalar_one_or_none()
    if sched is None:
        return
    # Ignore stale approval instances superseded by a newer confirmation/resubmission
    if (
        sched.active_approval_instance_id != instance.id
        or sched.exception_status != BillExceptionStatus.PENDING_APPROVAL.value
    ):
        return

    status_map = {
        "approved": BillExceptionStatus.APPROVED.value,
        "rejected": BillExceptionStatus.REJECTED.value,
        "returned": BillExceptionStatus.RETURNED.value,
    }
    target = status_map.get(instance.status)
    if target is None:
        return

    sched.exception_status = target
    if sched.contract_id is not None:
        db.add(
            AuditLog(
                actor_id=actor.id,
                actor_name=actor.display_name,
                event_type=f"recurring_bill.exception_{instance.status}",
                resource_type="contract",
                resource_id=str(sched.contract_id),
                comment=comment,
                metadata_json={
                    "schedule_id": str(sched.id),
                    "billing_period": sched.billing_period,
                    "bill_number": sched.bill_number,
                    "approval_instance_id": str(instance.id),
                    "confirmation_version": sched.confirmation_version,
                },
            )
        )


async def _sync_business_status(
    db: AsyncSession,
    instance: ApprovalInstance,
    actor: User,
    *,
    comment: str | None,
    return_target: str = "requester",
) -> None:
    """Reflect an instance decision on the business object it belongs to."""
    if instance.biz_type == ApprovalBizType.RECURRING_BILL.value:
        await _sync_recurring_bill_status(db, instance, actor, comment=comment)
        return

    if instance.biz_type != ApprovalBizType.PURCHASE_REQUISITION.value:
        return

    pr = (
        await db.execute(
            select(PurchaseRequisition).where(PurchaseRequisition.id == instance.biz_id)
        )
    ).scalar_one_or_none()
    if pr is None:
        return
    # Only a submitted PR transitions; anything else was decided elsewhere already.
    if pr.status != PRStatus.SUBMITTED.value:
        return

    now = datetime.now(UTC)
    if instance.status == "approved":
        pr.status = PRStatus.APPROVED.value
    elif instance.status == "rejected":
        pr.status = PRStatus.REJECTED.value
    elif instance.status == "returned":
        pr.returned_from_stage = "approval"
        if return_target == "procurement":
            pr.status = PRStatus.PENDING_PROCUREMENT_REVIEW.value
            pr.triage_entered_at = now
            pr.triage_assignee_id = pr.procurement_reviewed_by_id
        else:
            pr.status = PRStatus.RETURNED.value
    else:
        return

    pr.decided_at = now
    pr.decided_by_id = actor.id
    pr.decision_comment = comment


async def get_instance_for_biz(
    db: AsyncSession, biz_type: str, biz_id: UUID
) -> ApprovalInstance | None:
    stmt = (
        select(ApprovalInstance)
        .where(
            ApprovalInstance.biz_type == biz_type,
            ApprovalInstance.biz_id == biz_id,
        )
        .options(selectinload(ApprovalInstance.tasks).selectinload(ApprovalTask.assignee))
        .order_by(ApprovalInstance.submitted_at.desc())
    )
    instance = (await db.execute(stmt)).scalars().first()
    if instance is not None:
        instance.tasks.sort(key=lambda task: task.stage_order)
    return instance


async def count_pending_for_user(db: AsyncSession, user_id: UUID) -> int:
    stmt = select(func.count(ApprovalTask.id)).where(
        ApprovalTask.assignee_id == user_id,
        ApprovalTask.status == TASK_STATUS_PENDING,
    )
    return int((await db.execute(stmt)).scalar_one())
