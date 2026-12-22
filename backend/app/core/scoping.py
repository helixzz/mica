"""Row-level permission scoping — see ADR 0006 and mica-internal/decisions/0020-row-level-permissions.md."""

from __future__ import annotations

from typing import TYPE_CHECKING

from sqlalchemy import false, or_, select

from app.core.roles import FULL_ACCESS_ROLES, RFQ_HIDDEN_ROLES
from app.models import (
    PRStatus,
    PurchaseOrder,
    PurchaseRequisition,
    User,
    UserRole,
    pr_collaborators,
)

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession
    from sqlalchemy.sql.elements import ColumnElement


def has_full_access(user: User) -> bool:
    """Return True if user's role grants unrestricted data access."""
    return user.role in FULL_ACCESS_ROLES


def is_rfq_hidden(user: User) -> bool:
    """Return True if user should not see RFQ data."""
    return user.role in RFQ_HIDDEN_ROLES


def _own_or_collaborated_pr_filter(user: User) -> ColumnElement[bool]:
    collaborated_pr_ids = select(pr_collaborators.c.pr_id).where(
        pr_collaborators.c.user_id == user.id
    )
    return or_(
        PurchaseRequisition.requester_id == user.id,
        PurchaseRequisition.id.in_(collaborated_pr_ids),
    )


async def visible_pr_filter(session: AsyncSession, user: User) -> ColumnElement[bool] | None:
    """Return a WHERE clause restricting PR visibility, or None for full access.

    - Full-access roles (admin, procurement_mgr, it_buyer, finance_auditor): None
    - dept_manager: PR.department_id == user.department_id (or own/collaborated)
    - it_specialist: own/collaborated OR own department OR reviewed by this user
      (pending_it_review pool visibility is granted ONLY to configured IT triage reviewers!)
    - Designated IT triage reviewer (L1 or L2, regardless of base role): sees all
      ``pending_it_review`` PRs + PRs they previously IT-reviewed (``it_reviewed_by_id == user.id``)
      without exposing unrelated commercial PRs/POs/contracts.
    - requester: OR(own PR, collaborator on PR)
    """
    from app.services.pr_triage import is_user_in_it_triage_pool

    if has_full_access(user):
        return None

    own_or_collab = _own_or_collaborated_pr_filter(user)
    is_triage_reviewer = await is_user_in_it_triage_pool(session, user)

    clauses: list[ColumnElement[bool]] = [own_or_collab]

    if is_triage_reviewer:
        clauses.append(PurchaseRequisition.status == PRStatus.PENDING_IT_REVIEW.value)
        clauses.append(PurchaseRequisition.it_reviewed_by_id == user.id)

    if user.role == UserRole.DEPT_MANAGER.value:
        if user.department_id:
            clauses.append(PurchaseRequisition.department_id == user.department_id)
    elif user.role == UserRole.IT_SPECIALIST.value:
        clauses.append(PurchaseRequisition.it_reviewed_by_id == user.id)
        if user.department_id:
            clauses.append(PurchaseRequisition.department_id == user.department_id)

    return or_(*clauses) if len(clauses) > 1 else clauses[0]


async def visible_pr_id_subquery(session: AsyncSession, user: User):
    """Return a subquery of PR IDs visible to user, or None for full access."""
    flt = await visible_pr_filter(session, user)
    if flt is None:
        return None
    return select(PurchaseRequisition.id).where(flt)


async def _commercial_pr_id_subquery(user: User):
    """PR IDs whose downstream commercial records (PO / Contract) are visible to *user*.

    Decoupled from ``visible_pr_filter`` (ADR 0006 P0-1) so that:
    - ``requester`` never gains access to commercial POs / contracts;
    - ``it_specialist`` only sees POs / contracts for own, collaborated, or same-department
      PRs — NEVER for cross-department PRs they IT-reviewed.
    """
    if has_full_access(user):
        return None

    if user.role == UserRole.REQUESTER.value:
        return select(PurchaseRequisition.id).where(false())

    own_or_collab = _own_or_collaborated_pr_filter(user)
    if user.role in (UserRole.DEPT_MANAGER.value, UserRole.IT_SPECIALIST.value):
        if user.department_id:
            return select(PurchaseRequisition.id).where(
                or_(PurchaseRequisition.department_id == user.department_id, own_or_collab)
            )
        return select(PurchaseRequisition.id).where(own_or_collab)

    return select(PurchaseRequisition.id).where(false())


async def visible_po_id_subquery(session: AsyncSession, user: User):
    """Return a subquery of PO IDs visible to user, or None for full access.

    Decoupled from ``visible_pr_id_subquery`` for requester & it_specialist.
    """
    pr_sub = await _commercial_pr_id_subquery(user)
    if pr_sub is None:
        return None
    return select(PurchaseOrder.id).where(PurchaseOrder.pr_id.in_(pr_sub))


async def has_assigned_recurring_contract(session: AsyncSession, user: User) -> bool:
    """Return True if *user* is an owner or backup collaborator on any recurring service contract."""
    from app.models import Contract, ContractType

    uid_str = str(user.id)
    hit = (
        await session.execute(
            select(Contract.id)
            .where(
                Contract.contract_type == ContractType.RECURRING_SERVICE.value,
                or_(
                    Contract.owner_id == user.id,
                    Contract.collaborator_ids.contains([uid_str]),
                ),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    return hit is not None


async def visible_contract_id_subquery(session: AsyncSession, user: User):
    """Return a subquery of Contract IDs visible to user, or None for full access.

    Strict least-privilege rules (ADR 0007 RBAC hardening):
    - Full-access roles: all contracts;
    - ``po_linked`` contracts: visible when any linked PO is visible (never visible to requesters);
    - ``recurring_service`` contracts:
      - ``dept_manager``: own department OR owner OR backup collaborator;
      - ``it_specialist``: STRICTLY owner OR backup collaborator (never blanket whole-department);
      - ``requester``: STRICTLY owner OR backup collaborator (0 rows if unassigned).
    """
    from sqlalchemy import and_

    from app.models import Contract, ContractType, POContractLink

    if has_full_access(user):
        return None

    uid_str = str(user.id)
    is_owner_or_collab = or_(
        Contract.owner_id == user.id,
        Contract.collaborator_ids.contains([uid_str]),
    )

    clauses = []
    if user.role != UserRole.REQUESTER.value:
        po_sub = await visible_po_id_subquery(session, user)
        if po_sub is not None:
            linked_contract_ids = select(POContractLink.contract_id).where(
                POContractLink.po_id.in_(po_sub)
            )
            clauses.append(
                and_(
                    Contract.contract_type == ContractType.PO_LINKED.value,
                    or_(Contract.po_id.in_(po_sub), Contract.id.in_(linked_contract_ids)),
                )
            )

    if user.role == UserRole.DEPT_MANAGER.value:
        rec_cond = (
            or_(Contract.department_id == user.department_id, is_owner_or_collab)
            if user.department_id
            else is_owner_or_collab
        )
        clauses.append(
            and_(
                Contract.contract_type == ContractType.RECURRING_SERVICE.value,
                rec_cond,
            )
        )
    elif user.role in (UserRole.IT_SPECIALIST.value, UserRole.REQUESTER.value):
        clauses.append(
            and_(
                Contract.contract_type == ContractType.RECURRING_SERVICE.value,
                is_owner_or_collab,
            )
        )

    if not clauses:
        return select(Contract.id).where(false())
    return select(Contract.id).where(or_(*clauses))
