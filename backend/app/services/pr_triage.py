"""Employee intake sanitization, IT/Procurement triage, Fast-Track, and sanitized receipt services (ADR 0006)."""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.roles import (
    PROCUREMENT_TRIAGE_ROLES,
    PROFESSIONAL_INTAKE_ROLES,
)
from app.i18n import t
from app.models import (
    ApprovalBizType,
    AuditLog,
    CatalogVisibility,
    DeliveryAddress,
    Item,
    NotificationCategory,
    POItem,
    POStatus,
    PRFulfillmentLink,
    PRIntakeTrack,
    PRItem,
    PRRequestCategory,
    PRStatus,
    PurchaseOrder,
    PurchaseRequisition,
    Receipt,
    Shipment,
    ShipmentItem,
    User,
    UserRole,
    user_cost_centers,
)
from app.schemas import (
    PRConfirmReceiptIn,
    PRCreateIn,
    PREmployeeFulfillmentOut,
    PREmployeeReceiptItemOut,
    PRITReviewIn,
    PROut,
    PRProcurementReviewIn,
    PRUpdateIn,
)
from app.services import approval as approval_svc
from app.services import delivery_addresses as address_svc
from app.services.notifications import create_notification
from app.services.system_params import system_params

logger = logging.getLogger(__name__)


def _as_decimal(v: Decimal | int | float | str | None) -> Decimal:
    if v is None:
        return Decimal("0")
    return v if isinstance(v, Decimal) else Decimal(str(v))


def compute_line_amount(qty: Decimal, unit_price: Decimal | None) -> Decimal:
    if unit_price is None:
        return Decimal("0.0000")
    return (_as_decimal(qty) * _as_decimal(unit_price)).quantize(Decimal("0.0001"))


def compute_items_fingerprint(pr: PurchaseRequisition) -> str:
    """Deterministic fingerprint of request category + line specs for resubmit routing."""
    rows = sorted(
        (
            str(it.item_id or ""),
            (it.item_name or "").strip(),
            (it.specification or "").strip(),
            str(_as_decimal(it.qty)),
            bool(it.fulfilled_internally),
        )
        for it in (pr.items or [])
    )
    raw = json.dumps(
        {"request_category": pr.request_category, "items": rows},
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def redact_pr_out_for_role(out: PROut, role: str) -> PROut:
    """Explicit serializer-layer redaction for ordinary employees (requester)."""
    if role != UserRole.REQUESTER.value:
        return out
    for item in out.items:
        item.supplier_id = None
        item.fulfillment_breakdown = None
    return out


async def attach_pr_current_approver(db: AsyncSession, out: PROut) -> PROut:
    """Attach live pending approval stage & assignee display names onto PROut when submitted."""
    if out.status != PRStatus.SUBMITTED.value:
        return out
    from app.services import approval as approval_svc

    inst = await approval_svc.get_instance_for_biz(
        db, ApprovalBizType.PURCHASE_REQUISITION.value, out.id
    )
    if inst is None or inst.status != "pending":
        return out
    pending = [
        task
        for task in (inst.tasks or [])
        if task.status == "pending" and task.stage_order == inst.current_stage
    ]
    if not pending:
        pending = [task for task in (inst.tasks or []) if task.status == "pending"]
    if pending:
        out.current_approval_stage = pending[0].stage_name
        names: list[str] = []
        seen: set[str] = set()
        for task in pending:
            name = task.assignee.display_name if task.assignee else None
            if name and name not in seen:
                seen.add(name)
                names.append(name)
        out.current_approver_names = names
    return out


async def _get_allowed_cost_center_ids(db: AsyncSession, user_id: UUID) -> list[UUID]:
    rows = (
        (
            await db.execute(
                select(user_cost_centers.c.cost_center_id).where(
                    user_cost_centers.c.user_id == user_id
                )
            )
        )
        .scalars()
        .all()
    )
    return list(rows)


async def sanitize_requester_pr_payload(
    db: AsyncSession,
    actor: User,
    payload: PRCreateIn | PRUpdateIn,
    *,
    is_create: bool,
) -> dict[str, object]:
    """Enforce requester field locks, cost-center scope, public catalog items, and address visibility.

    Returns resolved override fields for ``requester``; returns an empty dict for
    non-requester roles.
    """
    if actor.role != UserRole.REQUESTER.value:
        return {}

    allowed_cc = await _get_allowed_cost_center_ids(db, actor.id)
    cost_center_id = payload.cost_center_id
    if cost_center_id is not None:
        if cost_center_id not in allowed_cc:
            raise HTTPException(403, "cost_center.not_allowed")
    elif is_create and len(allowed_cc) == 1:
        # Auto-inherit single authorized cost center for employees
        cost_center_id = allowed_cc[0]

    # Validate delivery address visibility if referenced
    if payload.delivery_address_id is not None:
        visible_addr = (
            await db.execute(
                select(DeliveryAddress.id).where(
                    DeliveryAddress.id == payload.delivery_address_id,
                    address_svc._visible_to(actor),
                )
            )
        ).scalar_one_or_none()
        if visible_addr is None:
            raise HTTPException(403, "address.not_found")

    # Validate items: only enabled public catalog items allowed; strip supplier_id
    if payload.items is not None:
        item_ids = {it.item_id for it in payload.items if it.item_id is not None}
        if item_ids:
            pub_ids = set(
                (
                    await db.execute(
                        select(Item.id).where(
                            Item.id.in_(item_ids),
                            Item.is_deleted.is_(False),
                            Item.is_enabled.is_(True),
                            Item.catalog_visibility == CatalogVisibility.PUBLIC.value,
                        )
                    )
                )
                .scalars()
                .all()
            )
            if item_ids - pub_ids:
                raise HTTPException(403, "item.not_in_public_catalog")
        for it in payload.items:
            it.supplier_id = None

    overrides: dict[str, object] = {
        "company_id": actor.company_id,
        "department_id": actor.department_id,
        "expense_type_id": None,
        "procurement_category_id": None,
        "preferred_first_approver_id": None,
    }
    if is_create or "cost_center_id" in payload.model_fields_set:
        overrides["cost_center_id"] = cost_center_id
    return overrides


async def _load_pr_locked(db: AsyncSession, pr_id: UUID) -> PurchaseRequisition | None:
    """Acquire row lock on PurchaseRequisition then load relations to prevent concurrent transitions."""
    locked_id = (
        await db.execute(
            select(PurchaseRequisition.id).where(PurchaseRequisition.id == pr_id).with_for_update()
        )
    ).scalar_one_or_none()
    if locked_id is None:
        return None
    result = await db.execute(
        select(PurchaseRequisition)
        .where(PurchaseRequisition.id == pr_id)
        .options(
            selectinload(PurchaseRequisition.items).selectinload(PRItem.fulfillment_links),
            selectinload(PurchaseRequisition.items).selectinload(PRItem.item),
            selectinload(PurchaseRequisition.requester),
            selectinload(PurchaseRequisition.company),
            selectinload(PurchaseRequisition.department),
            selectinload(PurchaseRequisition.cost_center),
            selectinload(PurchaseRequisition.expense_type),
            selectinload(PurchaseRequisition.procurement_category),
            selectinload(PurchaseRequisition.triage_assignee),
            selectinload(PurchaseRequisition.it_reviewed_by),
            selectinload(PurchaseRequisition.procurement_reviewed_by),
            selectinload(PurchaseRequisition.collaborators),
        )
    )
    return result.scalar_one_or_none()


async def _load_pr_full(db: AsyncSession, pr_id: UUID) -> PurchaseRequisition | None:
    result = await db.execute(
        select(PurchaseRequisition)
        .where(PurchaseRequisition.id == pr_id)
        .options(
            selectinload(PurchaseRequisition.items).selectinload(PRItem.fulfillment_links),
            selectinload(PurchaseRequisition.items).selectinload(PRItem.item),
            selectinload(PurchaseRequisition.requester),
            selectinload(PurchaseRequisition.company),
            selectinload(PurchaseRequisition.department),
            selectinload(PurchaseRequisition.cost_center),
            selectinload(PurchaseRequisition.expense_type),
            selectinload(PurchaseRequisition.procurement_category),
            selectinload(PurchaseRequisition.triage_assignee),
            selectinload(PurchaseRequisition.it_reviewed_by),
            selectinload(PurchaseRequisition.procurement_reviewed_by),
            selectinload(PurchaseRequisition.collaborators),
        )
    )
    return result.scalar_one_or_none()


async def _audit(
    db: AsyncSession,
    actor: User,
    event_type: str,
    pr_id: UUID,
    comment: str | None = None,
    metadata: dict | None = None,
) -> None:
    db.add(
        AuditLog(
            actor_id=actor.id,
            actor_name=actor.display_name,
            event_type=event_type,
            resource_type="purchase_requisition",
            resource_id=str(pr_id),
            comment=comment,
            metadata_json=metadata,
        )
    )


async def _notify_users(
    db: AsyncSession,
    user_ids: set[UUID],
    *,
    title_key: str,
    body: str,
    pr: PurchaseRequisition,
    meta: dict | None = None,
    category: NotificationCategory = NotificationCategory.TRIAGE,
    dedupe_key: str | None = None,
) -> None:
    for uid in user_ids:
        try:
            await create_notification(
                db,
                user_id=uid,
                category=category,
                title=lambda u: t(
                    title_key,
                    getattr(u, "preferred_locale", None) or "zh-CN",
                    title=pr.title,
                    pr_number=pr.pr_number,
                ),
                body=body,
                link_url=f"/purchase-requisitions/{pr.id}",
                biz_type=ApprovalBizType.PURCHASE_REQUISITION.value,
                biz_id=pr.id,
                dedupe_key=dedupe_key,
                meta={
                    "pr_no": pr.pr_number,
                    "pr_title": pr.title,
                    **(meta or {}),
                },
            )
        except Exception:
            logger.warning("failed to emit triage notification", exc_info=True)


async def _parse_uuid_param_list(db: AsyncSession, key: str) -> list[UUID]:
    raw = await system_params.get(db, key, "[]")
    if isinstance(raw, list):
        items = raw
    elif isinstance(raw, str):
        try:
            loaded = json.loads(raw)
            items = loaded if isinstance(loaded, list) else []
        except json.JSONDecodeError:
            items = []
    else:
        items = []

    parsed: list[UUID] = []
    seen: set[UUID] = set()
    for val in items:
        try:
            uid = UUID(str(val).strip())
            if uid not in seen:
                seen.add(uid)
                parsed.append(uid)
        except ValueError:
            continue
    return parsed


async def _active_user_ids_in(db: AsyncSession, ids: list[UUID]) -> set[UUID]:
    if not ids:
        return set()
    rows = (
        (await db.execute(select(User.id).where(User.id.in_(ids), User.is_active.is_(True))))
        .scalars()
        .all()
    )
    return set(rows)


async def get_it_triage_pools(db: AsyncSession) -> tuple[set[UUID], set[UUID], bool]:
    """Return ``(l1_user_ids, l2_user_ids, is_explicitly_configured)``.

    When neither ``pr.it_triage_l1_user_ids`` nor ``pr.it_triage_l2_user_ids`` has
    active configured users, falls back cleanly to active ``it_specialist`` users as L1
    for backwards compatibility.
    """
    l1_cfg = await _parse_uuid_param_list(db, "pr.it_triage_l1_user_ids")
    l2_cfg = await _parse_uuid_param_list(db, "pr.it_triage_l2_user_ids")
    l1_active = await _active_user_ids_in(db, l1_cfg)
    l2_active = await _active_user_ids_in(db, l2_cfg)
    if l1_active or l2_active:
        return l1_active, l2_active, True
    fallback = await _role_user_ids(db, (UserRole.IT_SPECIALIST.value,))
    return fallback, set(), False


async def is_user_in_it_triage_pool(db: AsyncSession, user: User) -> bool:
    if not user.is_active:
        return False
    if user.role == UserRole.ADMIN.value:
        return True
    l1_ids, l2_ids, _ = await get_it_triage_pools(db)
    return user.id in l1_ids or user.id in l2_ids


async def _role_user_ids(db: AsyncSession, roles: tuple[str, ...]) -> set[UUID]:
    rows = (
        (await db.execute(select(User.id).where(User.role.in_(roles), User.is_active.is_(True))))
        .scalars()
        .all()
    )
    return set(rows)


def _needs_it_review(pr: PurchaseRequisition) -> bool:
    """Return True if an employee-track PR must pass through IT pre-review."""
    if pr.request_category not in (
        PRRequestCategory.IT_HARDWARE.value,
        PRRequestCategory.SOFTWARE.value,
    ):
        return False
    external_lines = [it for it in pr.items if not it.fulfilled_internally]
    if not external_lines:
        return False
    # If every external line is a public catalog item marked skip_it_review=True, skip IT review
    for line in external_lines:
        item = line.item
        if (
            item is None
            or item.catalog_visibility != CatalogVisibility.PUBLIC.value
            or not item.skip_it_review
        ):
            return True
    return False


async def try_apply_fast_track(db: AsyncSession, pr: PurchaseRequisition) -> bool:
    """Check if *pr* qualifies for Public Catalog Fast-Track Auto-Coding.

    If eligible, locks external line unit prices to ``Item.catalog_guide_price``,
    fills ``procurement_category_id`` and ``expense_type_id``, and returns True.
    """
    max_amount = await system_params.get_int_or(db, "pr.fast_track_max_amount_cny", 5000)
    if max_amount <= 0:
        return False
    if pr.cost_center_id is None:
        return False
    if pr.currency != "CNY":
        return False

    external_lines = [it for it in pr.items if not it.fulfilled_internally]
    if not external_lines:
        return False

    cat_ids: set[UUID] = set()
    exp_ids: set[UUID] = set()
    projected_total = Decimal("0")

    for line in external_lines:
        item = line.item
        if (
            item is None
            or item.is_deleted
            or not item.is_enabled
            or item.catalog_visibility != CatalogVisibility.PUBLIC.value
            or not item.allow_auto_procurement_pass
            or item.catalog_guide_price is None
            or item.catalog_guide_price <= 0
            or item.category_id is None
            or item.default_expense_type_id is None
        ):
            return False
        cat_ids.add(item.category_id)
        exp_ids.add(item.default_expense_type_id)
        projected_total += compute_line_amount(line.qty, item.catalog_guide_price)

    if len(cat_ids) != 1 or len(exp_ids) != 1:
        return False
    if projected_total > Decimal(str(max_amount)):
        return False

    # Apply fast-track: lock line prices to guide price and auto-fill coding
    for line in external_lines:
        assert line.item is not None and line.item.catalog_guide_price is not None
        line.unit_price = line.item.catalog_guide_price
        line.amount = compute_line_amount(line.qty, line.unit_price)
    pr.total_amount = sum(
        (it.amount for it in pr.items if not it.fulfilled_internally),
        Decimal("0"),
    )
    pr.procurement_category_id = next(iter(cat_ids))
    pr.expense_type_id = next(iter(exp_ids))
    return True


async def _launch_formal_approval(db: AsyncSession, pr: PurchaseRequisition) -> None:
    """Create the ApprovalInstance for *pr* using the business requester & PR company_id."""
    requester = pr.requester
    if requester is None:
        requester = await db.get(User, pr.requester_id)
        if requester is None:
            raise HTTPException(404, "pr.requester_not_found")

    if pr.preferred_first_approver_id is not None:
        await approval_svc.validate_preferred_approver_or_raise(
            db,
            submitter=requester,
            biz_type=ApprovalBizType.PURCHASE_REQUISITION.value,
            amount=pr.total_amount,
            preferred_first_approver_id=pr.preferred_first_approver_id,
            requester_id=pr.requester_id,
            department_id=pr.department_id,
            cost_center_id=pr.cost_center_id,
            company_id=pr.company_id,
        )

    await approval_svc.create_instance_for_pr(
        db,
        submitter=requester,
        biz_type=ApprovalBizType.PURCHASE_REQUISITION.value,
        biz_id=pr.id,
        biz_number=pr.pr_number,
        title=pr.title,
        amount=pr.total_amount,
        requester_id=pr.requester_id,
        department_id=pr.department_id,
        cost_center_id=pr.cost_center_id,
        preferred_first_approver_id=pr.preferred_first_approver_id,
        company_id=pr.company_id,
    )


async def submit_pr_with_routing(db: AsyncSession, actor: User, pr_id: UUID) -> PurchaseRequisition:
    """Row-locked PR submission supporting both standard and employee intake tracks."""
    pr = await _load_pr_locked(db, pr_id)
    if pr is None:
        raise HTTPException(404, "pr.not_found")

    can_submit = (
        pr.requester_id == actor.id
        or actor.role == UserRole.ADMIN.value
        or (
            pr.intake_track == PRIntakeTrack.STANDARD.value
            and actor.role in PROCUREMENT_TRIAGE_ROLES
        )
    )
    if not can_submit:
        raise HTTPException(403, "insufficient_role")
    if pr.status not in (PRStatus.DRAFT.value, PRStatus.RETURNED.value):
        raise HTTPException(409, "pr.cannot_submit_non_draft")
    if not pr.items:
        raise HTTPException(422, "pr.no_items")

    now = datetime.now(UTC)
    if pr.requester_estimated_total is None:
        pr.requester_estimated_total = pr.total_amount

    # Standard (professional) track bypasses triage straight to formal approval
    if pr.intake_track == PRIntakeTrack.STANDARD.value:
        pr.status = PRStatus.SUBMITTED.value
        pr.submitted_at = now
        pr.triage_entered_at = None
        pr.triage_assignee_id = None
        await _launch_formal_approval(db, pr)
        await _audit(db, actor, "pr.submitted", pr.id, metadata={"track": "standard"})
        await db.commit()
        res = await _load_pr_full(db, pr.id)
        if res is None:
            raise HTTPException(404, "pr.not_found")
        return res

    # Employee track: determine IT review vs Fast-Track vs Procurement triage
    current_fp = compute_items_fingerprint(pr)
    needs_it = _needs_it_review(pr)
    # On resubmit from procurement_review/approval, skip IT review if already IT-reviewed & unchanged
    already_it_verified = (
        pr.it_reviewed_at is not None
        and pr.it_review_items_fingerprint == current_fp
        and pr.returned_from_stage != "it_review"
    )

    if needs_it and not already_it_verified:
        pr.status = PRStatus.PENDING_IT_REVIEW.value
        pr.submitted_at = pr.submitted_at or now
        pr.triage_entered_at = now
        pr.triage_assignee_id = None
        await _audit(db, actor, "pr.submitted_to_it_review", pr.id)
        l1_users, l2_users, _ = await get_it_triage_pools(db)
        initial_recipients = l1_users or l2_users
        await _notify_users(
            db,
            initial_recipients,
            title_key="notification.triage.pending_it_review",
            body=f"{pr.pr_number} · {pr.title}",
            pr=pr,
            meta={"kind": "triage_it_pending"},
        )
    elif await try_apply_fast_track(db, pr):
        pr.status = PRStatus.SUBMITTED.value
        pr.submitted_at = pr.submitted_at or now
        pr.triage_entered_at = None
        pr.triage_assignee_id = None
        await _launch_formal_approval(db, pr)
        await _audit(
            db,
            actor,
            "pr.fast_tracked",
            pr.id,
            metadata={"track": "employee", "fast_track": True, "total": str(pr.total_amount)},
        )
    else:
        pr.status = PRStatus.PENDING_PROCUREMENT_REVIEW.value
        pr.submitted_at = pr.submitted_at or now
        pr.triage_entered_at = now
        pr.triage_assignee_id = None
        await _audit(db, actor, "pr.submitted_to_procurement_review", pr.id)
        proc_users = await _role_user_ids(
            db, (UserRole.IT_BUYER.value, UserRole.PROCUREMENT_MGR.value)
        )
        await _notify_users(
            db,
            proc_users,
            title_key="notification.triage.pending_procurement_review",
            body=f"{pr.pr_number} · {pr.title}",
            pr=pr,
            meta={"kind": "triage_procurement_pending"},
        )

    await db.commit()
    res = await _load_pr_full(db, pr.id)
    if res is None:
        raise HTTPException(404, "pr.not_found")
    return res


async def claim_triage_pr(db: AsyncSession, actor: User, pr_id: UUID) -> PurchaseRequisition:
    """Claim a pending IT or Procurement triage PR to prevent duplicate concurrent work."""
    pr = await _load_pr_locked(db, pr_id)
    if pr is None:
        raise HTTPException(404, "pr.not_found")

    if pr.status == PRStatus.PENDING_IT_REVIEW.value:
        if not await is_user_in_it_triage_pool(db, actor):
            raise HTTPException(403, "insufficient_role")
    elif pr.status == PRStatus.PENDING_PROCUREMENT_REVIEW.value:
        if actor.role not in PROCUREMENT_TRIAGE_ROLES:
            raise HTTPException(403, "insufficient_role")
    else:
        raise HTTPException(409, "pr.not_in_triage")

    pr.triage_assignee_id = actor.id
    await _audit(
        db,
        actor,
        "pr.triage_claimed",
        pr.id,
        metadata={"stage": pr.status, "assignee": actor.display_name},
    )
    await db.commit()
    res = await _load_pr_full(db, pr.id)
    if res is None:
        raise HTTPException(404, "pr.not_found")
    return res


async def review_pr_by_it(
    db: AsyncSession, actor: User, pr_id: UUID, payload: PRITReviewIn
) -> PurchaseRequisition:
    """Designated IT Helpdesk reviewer pre-review: refine specs, mark internal stock lines, pass or return."""
    if not await is_user_in_it_triage_pool(db, actor):
        raise HTTPException(403, "insufficient_role")

    pr = await _load_pr_locked(db, pr_id)
    if pr is None:
        raise HTTPException(404, "pr.not_found")
    if pr.status != PRStatus.PENDING_IT_REVIEW.value:
        raise HTTPException(409, "pr.not_pending_it_review")

    now = datetime.now(UTC)
    line_map = {it.id: it for it in pr.items}
    diff_items: list[dict[str, object]] = []

    for upd in payload.item_updates:
        line = line_map.get(upd.line_id)
        if line is None:
            raise HTTPException(404, "pr.item_not_found")
        changes: dict[str, object] = {"line_no": line.line_no}
        if upd.item_id is not None and upd.item_id != line.item_id:
            item_obj = await db.get(Item, upd.item_id)
            if item_obj is None or item_obj.is_deleted or not item_obj.is_enabled:
                raise HTTPException(404, "item.not_found")
            changes["item_id"] = {"old": str(line.item_id), "new": str(upd.item_id)}
            line.item_id = upd.item_id
            line.item = item_obj
        if upd.item_name is not None and upd.item_name != line.item_name:
            changes["item_name"] = {"old": line.item_name, "new": upd.item_name}
            line.item_name = upd.item_name
        if "specification" in upd.model_fields_set and upd.specification != line.specification:
            changes["specification"] = {"old": line.specification, "new": upd.specification}
            line.specification = upd.specification
        if upd.qty is not None and _as_decimal(upd.qty) != _as_decimal(line.qty):
            changes["qty"] = {"old": str(line.qty), "new": str(upd.qty)}
            line.qty = _as_decimal(upd.qty)
            line.amount = compute_line_amount(line.qty, line.unit_price)
        if upd.uom is not None and upd.uom != line.uom:
            changes["uom"] = {"old": line.uom, "new": upd.uom}
            line.uom = upd.uom
        if upd.fulfilled_internally is not None:
            changes["fulfilled_internally"] = {
                "old": line.fulfilled_internally,
                "new": upd.fulfilled_internally,
            }
            line.fulfilled_internally = upd.fulfilled_internally
        if "internal_fulfillment_note" in upd.model_fields_set:
            line.internal_fulfillment_note = upd.internal_fulfillment_note
        if len(changes) > 1:
            diff_items.append(changes)

    # Recompute external total
    pr.total_amount = sum(
        (it.amount for it in pr.items if not it.fulfilled_internally),
        Decimal("0"),
    )
    pr.it_reviewed_by_id = actor.id
    pr.it_reviewed_at = now
    pr.it_review_comment = payload.comment

    if payload.action == "return":
        pr.status = PRStatus.RETURNED.value
        pr.returned_from_stage = "it_review"
        pr.decision_comment = payload.comment
        pr.triage_assignee_id = None
        pr.triage_entered_at = None
        await _audit(
            db,
            actor,
            "pr.it_returned",
            pr.id,
            comment=payload.comment,
            metadata={"diff": diff_items} if diff_items else None,
        )
        await _notify_users(
            db,
            {pr.requester_id},
            title_key="notification.triage.it_returned",
            body=payload.comment or pr.title,
            pr=pr,
            meta={"kind": "triage_it_returned", "comment": payload.comment or ""},
        )
    elif payload.action == "fulfill_internally" or all(it.fulfilled_internally for it in pr.items):
        for it in pr.items:
            it.fulfilled_internally = True
        pr.total_amount = Decimal("0")
        pr.status = PRStatus.FULFILLED_INTERNALLY.value
        pr.internal_fulfillment_note = payload.internal_fulfillment_note or payload.comment
        pr.triage_assignee_id = None
        pr.triage_entered_at = None
        pr.decided_at = now
        pr.decided_by_id = actor.id
        await _audit(
            db,
            actor,
            "pr.fulfilled_internally",
            pr.id,
            comment=pr.internal_fulfillment_note,
            metadata={"diff": diff_items} if diff_items else None,
        )
        await _notify_users(
            db,
            {pr.requester_id},
            title_key="notification.triage.fulfilled_internally",
            body=pr.internal_fulfillment_note or pr.title,
            pr=pr,
            meta={
                "kind": "triage_fulfilled_internally",
                "note": pr.internal_fulfillment_note or "",
            },
        )
    else:
        pr.it_review_items_fingerprint = compute_items_fingerprint(pr)
        pr.triage_assignee_id = None
        if await try_apply_fast_track(db, pr):
            pr.status = PRStatus.SUBMITTED.value
            pr.triage_entered_at = None
            await _launch_formal_approval(db, pr)
            await _audit(
                db,
                actor,
                "pr.it_approved_fast_track",
                pr.id,
                comment=payload.comment,
                metadata={"diff": diff_items, "fast_track": True},
            )
        else:
            pr.status = PRStatus.PENDING_PROCUREMENT_REVIEW.value
            pr.triage_entered_at = now
            await _audit(
                db,
                actor,
                "pr.it_approved",
                pr.id,
                comment=payload.comment,
                metadata={"diff": diff_items} if diff_items else None,
            )
            proc_users = await _role_user_ids(
                db, (UserRole.IT_BUYER.value, UserRole.PROCUREMENT_MGR.value)
            )
            await _notify_users(
                db,
                proc_users,
                title_key="notification.triage.pending_procurement_review",
                body=f"{pr.pr_number} · {pr.title}",
                pr=pr,
                meta={"kind": "triage_procurement_pending"},
            )

    await db.commit()
    res = await _load_pr_full(db, pr.id)
    if res is None:
        raise HTTPException(404, "pr.not_found")
    return res


async def review_pr_by_procurement(
    db: AsyncSession, actor: User, pr_id: UUID, payload: PRProcurementReviewIn
) -> PurchaseRequisition:
    """Procurement triage: complete accounting coding, calibrate prices, and push to approval."""
    if actor.role not in PROCUREMENT_TRIAGE_ROLES:
        raise HTTPException(403, "insufficient_role")

    pr = await _load_pr_locked(db, pr_id)
    if pr is None:
        raise HTTPException(404, "pr.not_found")
    if pr.status != PRStatus.PENDING_PROCUREMENT_REVIEW.value:
        raise HTTPException(409, "pr.not_pending_procurement_review")

    now = datetime.now(UTC)
    diff: dict[str, object] = {}

    if "company_id" in payload.model_fields_set and payload.company_id is not None:
        if payload.company_id != pr.company_id:
            diff["company_id"] = {
                "old": str(pr.company_id) if pr.company_id else None,
                "new": str(payload.company_id),
            }
            pr.company_id = payload.company_id
    if "cost_center_id" in payload.model_fields_set and payload.cost_center_id is not None:
        if payload.cost_center_id != pr.cost_center_id:
            diff["cost_center_id"] = {
                "old": str(pr.cost_center_id) if pr.cost_center_id else None,
                "new": str(payload.cost_center_id),
            }
            pr.cost_center_id = payload.cost_center_id
    if "expense_type_id" in payload.model_fields_set and payload.expense_type_id is not None:
        if payload.expense_type_id != pr.expense_type_id:
            diff["expense_type_id"] = {
                "old": str(pr.expense_type_id) if pr.expense_type_id else None,
                "new": str(payload.expense_type_id),
            }
            pr.expense_type_id = payload.expense_type_id
    if (
        "procurement_category_id" in payload.model_fields_set
        and payload.procurement_category_id is not None
    ):
        if payload.procurement_category_id != pr.procurement_category_id:
            diff["procurement_category_id"] = {
                "old": str(pr.procurement_category_id) if pr.procurement_category_id else None,
                "new": str(payload.procurement_category_id),
            }
            pr.procurement_category_id = payload.procurement_category_id
    if payload.currency is not None and payload.currency != pr.currency:
        diff["currency"] = {"old": pr.currency, "new": payload.currency}
        pr.currency = payload.currency

    line_map = {it.id: it for it in pr.items}
    item_diffs: list[dict[str, object]] = []
    for upd in payload.item_updates:
        line = line_map.get(upd.line_id)
        if line is None:
            raise HTTPException(404, "pr.item_not_found")
        if line.fulfilled_internally:
            continue
        changes: dict[str, object] = {"line_no": line.line_no}
        if upd.item_id is not None and upd.item_id != line.item_id:
            item_obj = await db.get(Item, upd.item_id)
            if item_obj is None or item_obj.is_deleted or not item_obj.is_enabled:
                raise HTTPException(404, "item.not_found")
            changes["item_id"] = {"old": str(line.item_id), "new": str(upd.item_id)}
            line.item_id = upd.item_id
        if upd.item_name is not None and upd.item_name != line.item_name:
            changes["item_name"] = {"old": line.item_name, "new": upd.item_name}
            line.item_name = upd.item_name
        if "specification" in upd.model_fields_set and upd.specification != line.specification:
            changes["specification"] = {"old": line.specification, "new": upd.specification}
            line.specification = upd.specification
        if upd.qty is not None and _as_decimal(upd.qty) != _as_decimal(line.qty):
            changes["qty"] = {"old": str(line.qty), "new": str(upd.qty)}
            line.qty = _as_decimal(upd.qty)
        if upd.uom is not None and upd.uom != line.uom:
            changes["uom"] = {"old": line.uom, "new": upd.uom}
            line.uom = upd.uom
        if upd.unit_price is not None and _as_decimal(upd.unit_price) != _as_decimal(
            line.unit_price
        ):
            changes["unit_price"] = {
                "old": str(line.unit_price) if line.unit_price is not None else None,
                "new": str(upd.unit_price),
            }
            line.unit_price = _as_decimal(upd.unit_price)
        line.amount = compute_line_amount(line.qty, line.unit_price)
        if len(changes) > 1:
            item_diffs.append(changes)

    if item_diffs:
        diff["items"] = item_diffs

    old_total = pr.total_amount
    pr.total_amount = sum(
        (it.amount for it in pr.items if not it.fulfilled_internally),
        Decimal("0"),
    )
    if pr.total_amount != old_total:
        diff["total_amount"] = {"old": str(old_total), "new": str(pr.total_amount)}

    pr.procurement_reviewed_by_id = actor.id
    pr.procurement_reviewed_at = now
    pr.procurement_review_comment = payload.comment

    if payload.action == "return":
        pr.status = PRStatus.RETURNED.value
        pr.returned_from_stage = "procurement_review"
        pr.decision_comment = payload.comment
        pr.triage_assignee_id = None
        pr.triage_entered_at = None
        await _audit(
            db,
            actor,
            "pr.procurement_returned",
            pr.id,
            comment=payload.comment,
            metadata={"diff": diff} if diff else None,
        )
        await _notify_users(
            db,
            {pr.requester_id},
            title_key="notification.triage.procurement_returned",
            body=payload.comment or pr.title,
            pr=pr,
            meta={"kind": "triage_procurement_returned", "comment": payload.comment or ""},
        )
    else:
        # Validate mandatory accounting coding before formal approval
        if pr.cost_center_id is None:
            raise HTTPException(422, "pr.missing_cost_center")
        if pr.expense_type_id is None:
            raise HTTPException(422, "pr.missing_expense_type")
        if pr.procurement_category_id is None:
            raise HTTPException(422, "pr.missing_procurement_category")

        external_lines = [it for it in pr.items if not it.fulfilled_internally]
        if not external_lines:
            raise HTTPException(422, "pr.no_external_items")
        if any(it.unit_price is None or it.unit_price <= 0 for it in external_lines):
            raise HTTPException(422, "pr.items_missing_unit_price")

        # Dual-threshold price calibration check (zero-new-state policy from ADR 0006)
        notify_price_jump = False
        est = pr.requester_estimated_total
        if est is not None and est > 0 and pr.total_amount > est:
            abs_diff = pr.total_amount - est
            pct_increase = (abs_diff / est) * Decimal("100")
            pct_thresh = await system_params.get_int_or(db, "pr.price_calibration_notify_pct", 30)
            abs_thresh = await system_params.get_int_or(
                db, "pr.price_calibration_min_abs_cny", 2000
            )
            if pct_increase >= Decimal(str(pct_thresh)) and abs_diff >= Decimal(str(abs_thresh)):
                notify_price_jump = True
                if not (payload.comment and payload.comment.strip()):
                    raise HTTPException(422, "pr.calibration_comment_required")

        pr.status = PRStatus.SUBMITTED.value
        pr.triage_assignee_id = None
        pr.triage_entered_at = None
        await _launch_formal_approval(db, pr)
        await _audit(
            db,
            actor,
            "pr.procurement_pushed_approval",
            pr.id,
            comment=payload.comment,
            metadata={
                "diff": diff,
                "estimated_total": str(est) if est is not None else None,
                "calibrated_total": str(pr.total_amount),
                "price_jump_notified": notify_price_jump,
            },
        )
        if notify_price_jump:
            await _notify_users(
                db,
                {pr.requester_id},
                title_key="notification.triage.price_calibrated",
                body=(
                    f"{pr.pr_number}: {est} → {pr.total_amount} {pr.currency}"
                    f" ({payload.comment or ''})"
                ),
                pr=pr,
                meta={
                    "kind": "triage_price_calibrated",
                    "estimated_total": str(est),
                    "calibrated_total": str(pr.total_amount),
                    "currency": pr.currency,
                    "comment": payload.comment or "",
                },
            )

    await db.commit()
    res = await _load_pr_full(db, pr.id)
    if res is None:
        raise HTTPException(404, "pr.not_found")
    return res


async def withdraw_pr(db: AsyncSession, actor: User, pr_id: UUID) -> PurchaseRequisition:
    """Allow requester (or admin) to withdraw a pending PR back to draft before any approval decision."""
    pr = await _load_pr_locked(db, pr_id)
    if pr is None:
        raise HTTPException(404, "pr.not_found")
    if pr.requester_id != actor.id and actor.role != UserRole.ADMIN.value:
        raise HTTPException(403, "insufficient_role")

    if pr.status in (
        PRStatus.PENDING_IT_REVIEW.value,
        PRStatus.PENDING_PROCUREMENT_REVIEW.value,
    ):
        pass
    elif pr.status == PRStatus.SUBMITTED.value:
        # Allowed only if no approval task on the active instance has been acted on yet
        inst = await approval_svc.get_instance_for_biz(
            db, ApprovalBizType.PURCHASE_REQUISITION.value, pr.id
        )
        if inst is not None and any(tsk.acted_at is not None for tsk in (inst.tasks or [])):
            raise HTTPException(409, "pr.cannot_withdraw_already_acted")
        await approval_svc.cancel_pending_instances_for_biz(
            db, ApprovalBizType.PURCHASE_REQUISITION.value, pr.id, reason="withdrawn_by_requester"
        )
    else:
        raise HTTPException(409, "pr.cannot_withdraw_status")

    old_status = pr.status
    pr.status = PRStatus.DRAFT.value
    pr.triage_assignee_id = None
    pr.triage_entered_at = None
    await _audit(
        db,
        actor,
        "pr.withdrawn",
        pr.id,
        metadata={"from_status": old_status},
    )
    await db.commit()
    res = await _load_pr_full(db, pr.id)
    if res is None:
        raise HTTPException(404, "pr.not_found")
    return res


async def get_coding_suggestions(db: AsyncSession, pr_id: UUID) -> dict[str, str | None]:
    """Return most-used (cost_center_id, expense_type_id, procurement_category_id) for this PR's dept (30d)."""
    pr = await db.get(PurchaseRequisition, pr_id)
    if pr is None or pr.department_id is None:
        return {
            "cost_center_id": None,
            "expense_type_id": None,
            "procurement_category_id": None,
        }
    since = datetime.now(UTC) - timedelta(days=30)

    async def _top_value(col):
        row = (
            await db.execute(
                select(col, func.count(PurchaseRequisition.id).label("cnt"))
                .where(
                    PurchaseRequisition.department_id == pr.department_id,
                    PurchaseRequisition.created_at >= since,
                    col.is_not(None),
                )
                .group_by(col)
                .order_by(func.count(PurchaseRequisition.id).desc())
                .limit(1)
            )
        ).first()
        return str(row[0]) if row and row[0] else None

    return {
        "cost_center_id": await _top_value(PurchaseRequisition.cost_center_id),
        "expense_type_id": await _top_value(PurchaseRequisition.expense_type_id),
        "procurement_category_id": await _top_value(PurchaseRequisition.procurement_category_id),
    }


async def get_employee_fulfillment(
    db: AsyncSession, actor: User, pr_id: UUID
) -> PREmployeeFulfillmentOut:
    """Return sanitized PR fulfillment stage and pending-receipt lines without PO/supplier leaks."""
    from app.services.purchase import get_pr

    pr = await get_pr(db, actor, pr_id)
    if pr.status == PRStatus.FULFILLED_INTERNALLY.value:
        return PREmployeeFulfillmentOut(
            pr_id=pr.id,
            stage="fulfilled_internally",
            can_confirm_receipt=False,
            pending_receipt_count=0,
            items=[
                PREmployeeReceiptItemOut(
                    pr_item_id=it.id,
                    line_no=it.line_no,
                    item_name=it.item_name,
                    specification=it.specification,
                    uom=it.uom,
                    qty_ordered=it.qty,
                    qty_shipped=Decimal("0"),
                    qty_received=it.qty,
                    qty_pending_receipt=Decimal("0"),
                    fulfilled_internally=True,
                    internal_fulfillment_note=it.internal_fulfillment_note
                    or pr.internal_fulfillment_note,
                )
                for it in pr.items
            ],
        )

    pr_item_ids = [it.id for it in pr.items]
    # Find linked non-cancelled POItems either via PRFulfillmentLink or direct po_items.pr_item_id
    link_rows = (
        await db.execute(
            select(PRFulfillmentLink.pr_item_id, PRFulfillmentLink.po_item_id)
            .join(POItem, POItem.id == PRFulfillmentLink.po_item_id)
            .join(PurchaseOrder, PurchaseOrder.id == POItem.po_id)
            .where(
                PRFulfillmentLink.pr_item_id.in_(pr_item_ids),
                PurchaseOrder.status != POStatus.CANCELLED.value,
            )
        )
    ).all()
    direct_po_items = (
        await db.execute(
            select(POItem.pr_item_id, POItem.id)
            .join(PurchaseOrder, PurchaseOrder.id == POItem.po_id)
            .where(
                POItem.pr_item_id.in_(pr_item_ids),
                PurchaseOrder.status != POStatus.CANCELLED.value,
            )
        )
    ).all()

    pr_to_po_items: dict[UUID, set[UUID]] = {pid: set() for pid in pr_item_ids}
    all_po_item_ids: set[UUID] = set()
    for pid, po_item_id in list(link_rows) + list(direct_po_items):
        if pid in pr_to_po_items and po_item_id is not None:
            pr_to_po_items[pid].add(po_item_id)
            all_po_item_ids.add(po_item_id)

    po_items_by_id: dict[UUID, POItem] = {}
    shipped_by_po_item: dict[UUID, Decimal] = {}
    if all_po_item_ids:
        po_item_objs = (
            (await db.execute(select(POItem).where(POItem.id.in_(all_po_item_ids)))).scalars().all()
        )
        po_items_by_id = {p.id: p for p in po_item_objs}
        ship_rows = (
            await db.execute(
                select(
                    ShipmentItem.po_item_id, func.coalesce(func.sum(ShipmentItem.qty_shipped), 0)
                )
                .join(Shipment, Shipment.id == ShipmentItem.shipment_id)
                .where(
                    ShipmentItem.po_item_id.in_(all_po_item_ids),
                    Shipment.status != "cancelled",
                )
                .group_by(ShipmentItem.po_item_id)
            )
        ).all()
        shipped_by_po_item = {row[0]: _as_decimal(row[1]) for row in ship_rows}

    out_items: list[PREmployeeReceiptItemOut] = []
    any_po = bool(po_items_by_id)
    any_shipped = False
    any_received = False
    all_external_received = True
    pending_receipt_count = 0

    for it in pr.items:
        if it.fulfilled_internally:
            out_items.append(
                PREmployeeReceiptItemOut(
                    pr_item_id=it.id,
                    line_no=it.line_no,
                    item_name=it.item_name,
                    specification=it.specification,
                    uom=it.uom,
                    qty_ordered=it.qty,
                    qty_shipped=Decimal("0"),
                    qty_received=it.qty,
                    qty_pending_receipt=Decimal("0"),
                    fulfilled_internally=True,
                    internal_fulfillment_note=it.internal_fulfillment_note,
                )
            )
            continue

        linked_ids = pr_to_po_items.get(it.id, set())
        qty_shipped = sum(
            (shipped_by_po_item.get(pid, Decimal("0")) for pid in linked_ids), Decimal("0")
        )
        qty_received = sum(
            (
                _as_decimal(po_items_by_id[pid].qty_received)
                for pid in linked_ids
                if pid in po_items_by_id
            ),
            Decimal("0"),
        )
        qty_ordered = _as_decimal(it.qty)
        # Pending receipt = shipped (or ordered when PO exists) minus received, capped >= 0
        receivable_cap = (
            qty_shipped if qty_shipped > 0 else (qty_ordered if linked_ids else Decimal("0"))
        )
        qty_pending = max(Decimal("0"), receivable_cap - qty_received)
        if qty_shipped > 0:
            any_shipped = True
        if qty_received > 0:
            any_received = True
        if qty_received < qty_ordered:
            all_external_received = False
        if qty_pending > 0 and (qty_shipped > 0 or linked_ids):
            pending_receipt_count += 1

        out_items.append(
            PREmployeeReceiptItemOut(
                pr_item_id=it.id,
                line_no=it.line_no,
                item_name=it.item_name,
                specification=it.specification,
                uom=it.uom,
                qty_ordered=qty_ordered,
                qty_shipped=qty_shipped,
                qty_received=qty_received,
                qty_pending_receipt=qty_pending,
                fulfilled_internally=False,
            )
        )

    if pr.status not in (
        PRStatus.APPROVED.value,
        PRStatus.PARTIALLY_CONVERTED.value,
        PRStatus.CONVERTED.value,
    ):
        stage = "not_started"
    elif not any_po:
        stage = "sourcing"
    elif all_external_received and any_received:
        stage = "received"
    elif any_received:
        stage = "partially_received"
    elif any_shipped:
        stage = "in_transit"
    else:
        stage = "ordered"

    can_confirm = (
        pending_receipt_count > 0
        and stage in ("ordered", "in_transit", "partially_received")
        and (pr.requester_id == actor.id or actor.role in PROFESSIONAL_INTAKE_ROLES)
    )

    return PREmployeeFulfillmentOut(
        pr_id=pr.id,
        stage=stage,
        can_confirm_receipt=can_confirm,
        pending_receipt_count=pending_receipt_count,
        items=out_items,
    )


async def confirm_pr_receipt(
    db: AsyncSession, actor: User, pr_id: UUID, payload: PRConfirmReceiptIn
) -> PREmployeeFulfillmentOut:
    """Confirm goods receipt at the PR level without exposing PO/supplier ids to the requester."""
    from app.services import flow as flow_svc
    from app.services.purchase import get_pr

    pr = await get_pr(db, actor, pr_id)
    if pr.requester_id != actor.id and actor.role not in PROFESSIONAL_INTAKE_ROLES:
        raise HTTPException(403, "insufficient_role")

    summary = await get_employee_fulfillment(db, actor, pr.id)
    if not summary.can_confirm_receipt:
        raise HTTPException(409, "pr.nothing_pending_receipt")

    requested_by_pr_item: dict[UUID, Decimal] = {}
    if payload.lines:
        for line_in in payload.lines:
            requested_by_pr_item[line_in.pr_item_id] = _as_decimal(line_in.qty_received)
    else:
        # Default: confirm all pending quantities in one click
        for it in summary.items:
            if not it.fulfilled_internally and it.qty_pending_receipt > 0:
                requested_by_pr_item[it.pr_item_id] = it.qty_pending_receipt

    if not requested_by_pr_item:
        raise HTTPException(422, "pr.no_receipt_lines")

    recorded = 0
    for pr_item_id, qty_to_receive in requested_by_pr_item.items():
        if qty_to_receive <= 0:
            continue
        link_po_item_ids = list(
            (
                await db.execute(
                    select(PRFulfillmentLink.po_item_id)
                    .join(POItem, POItem.id == PRFulfillmentLink.po_item_id)
                    .join(PurchaseOrder, PurchaseOrder.id == POItem.po_id)
                    .where(
                        PRFulfillmentLink.pr_item_id == pr_item_id,
                        PurchaseOrder.status != POStatus.CANCELLED.value,
                    )
                )
            )
            .scalars()
            .all()
        )
        direct_ids = list(
            (
                await db.execute(
                    select(POItem.id)
                    .join(PurchaseOrder, PurchaseOrder.id == POItem.po_id)
                    .where(
                        POItem.pr_item_id == pr_item_id,
                        PurchaseOrder.status != POStatus.CANCELLED.value,
                    )
                )
            )
            .scalars()
            .all()
        )
        po_item_ids = list(dict.fromkeys([*link_po_item_ids, *direct_ids]))
        if not po_item_ids:
            continue

        remaining = qty_to_receive
        po_items = (
            (await db.execute(select(POItem).where(POItem.id.in_(po_item_ids)))).scalars().all()
        )
        for po_item in po_items:
            if remaining <= 0:
                break
            open_qty = max(
                Decimal("0"), _as_decimal(po_item.qty) - _as_decimal(po_item.qty_received)
            )
            if open_qty <= 0:
                continue
            take = min(remaining, open_qty)
            receipt = Receipt(
                po_id=po_item.po_id,
                po_item_id=po_item.id,
                qty=take,
                received_by_id=actor.id,
                received_at=datetime.now(UTC),
                notes=payload.notes,
            )
            db.add(receipt)
            await db.flush()
            await flow_svc.recompute_po_receipt(db, po_item.po_id)
            remaining -= take
            recorded += 1

    if recorded == 0:
        raise HTTPException(409, "pr.nothing_pending_receipt")

    await _audit(
        db,
        actor,
        "pr.receipt_confirmed",
        pr.id,
        comment=payload.notes,
        metadata={"receipts_recorded": recorded},
    )
    await db.commit()
    return await get_employee_fulfillment(db, actor, pr.id)


async def scan_overdue_triage_prs(db: AsyncSession) -> dict[str, int]:
    """Two-tier IT triage reminders & L2 escalation + Procurement triage SLA reminders.

    For ``pending_it_review``:
      1. After ``pr.it_triage_l1_remind_hours`` (default 4h): remind assignee or L1 pool
         (deduped per PR + day so the 2h scheduler never spams).
      2. After ``pr.triage_sla_hours`` (default 24h): escalate to L2 fallback supervisors
         (e.g. Helpdesk manager), also reminding any unassigned L1 / assignee once per day.
    For ``pending_procurement_review``:
      - After ``pr.triage_sla_hours``: remind assignee or procurement triage pool (deduped per day).
    """
    sla_hours = await system_params.get_int_or(db, "pr.triage_sla_hours", 24)
    l1_remind_hours = await system_params.get_int_or(db, "pr.it_triage_l1_remind_hours", 4)
    min_hours = min(
        [h for h in (sla_hours, l1_remind_hours) if h > 0],
        default=0,
    )
    if min_hours <= 0:
        return {"scanned": 0, "notified": 0}

    now = datetime.now(UTC)
    earliest_cutoff = now - timedelta(hours=min_hours)
    rows = (
        (
            await db.execute(
                select(PurchaseRequisition).where(
                    PurchaseRequisition.status.in_(
                        (
                            PRStatus.PENDING_IT_REVIEW.value,
                            PRStatus.PENDING_PROCUREMENT_REVIEW.value,
                        )
                    ),
                    PurchaseRequisition.triage_entered_at.is_not(None),
                    PurchaseRequisition.triage_entered_at <= earliest_cutoff,
                )
            )
        )
        .scalars()
        .all()
    )
    if not rows:
        return {"scanned": 0, "notified": 0}

    l1_pool, l2_pool, _ = await get_it_triage_pools(db)
    proc_pool = await _role_user_ids(db, (UserRole.IT_BUYER.value, UserRole.PROCUREMENT_MGR.value))
    today_tag = now.strftime("%Y-%m-%d")
    notified = 0

    for pr in rows:
        assert pr.triage_entered_at is not None
        entered = (
            pr.triage_entered_at
            if pr.triage_entered_at.tzinfo is not None
            else pr.triage_entered_at.replace(tzinfo=UTC)
        )
        waited_hours = int((now - entered).total_seconds() // 3600)

        if pr.status == PRStatus.PENDING_IT_REVIEW.value:
            if l1_remind_hours > 0 and waited_hours >= l1_remind_hours:
                l1_targets = {pr.triage_assignee_id} if pr.triage_assignee_id else set(l1_pool)
                if l1_targets:
                    await _notify_users(
                        db,
                        l1_targets,
                        title_key="notification.triage.it_l1_reminder",
                        body=f"{pr.pr_number} · {pr.title} ({waited_hours}h)",
                        pr=pr,
                        dedupe_key=f"triage_it_l1:{pr.id}:{today_tag}",
                        meta={
                            "kind": "triage_it_l1_reminder",
                            "stage": pr.status,
                            "waited_hours": waited_hours,
                            "dedupe_day": today_tag,
                        },
                    )
                    notified += len(l1_targets)

            if sla_hours > 0 and waited_hours >= sla_hours:
                l2_targets = (
                    set(l2_pool)
                    if l2_pool
                    else ({pr.triage_assignee_id} if pr.triage_assignee_id else set(l1_pool))
                )
                if l2_targets:
                    await _notify_users(
                        db,
                        l2_targets,
                        title_key="notification.triage.it_l2_escalated",
                        body=f"{pr.pr_number} · {pr.title} ({waited_hours}h)",
                        pr=pr,
                        dedupe_key=f"triage_it_l2:{pr.id}:{today_tag}",
                        meta={
                            "kind": "triage_it_l2_escalated",
                            "stage": pr.status,
                            "waited_hours": waited_hours,
                            "dedupe_day": today_tag,
                        },
                    )
                    notified += len(l2_targets)
        else:
            if sla_hours <= 0 or waited_hours < sla_hours:
                continue
            proc_targets = {pr.triage_assignee_id} if pr.triage_assignee_id else set(proc_pool)
            if not proc_targets:
                continue
            await _notify_users(
                db,
                proc_targets,
                title_key="notification.triage.sla_overdue",
                body=f"{pr.pr_number} · {pr.title} ({waited_hours}h)",
                pr=pr,
                dedupe_key=f"triage_proc_sla:{pr.id}:{today_tag}",
                meta={
                    "kind": "triage_sla_overdue",
                    "stage": pr.status,
                    "waited_hours": waited_hours,
                    "dedupe_day": today_tag,
                },
            )
            notified += len(proc_targets)

    await db.commit()
    return {"scanned": len(rows), "notified": notified}
