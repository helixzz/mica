"""Feishu native payment approval integration service.

Handles the full lifecycle between Mica payment schedules / payment records and
the enterprise Feishu native payment approval workflow:

1. Reading and caching the live Feishu approval definition (dynamic widget
   options and initiator-selected approver candidate pools).
2. Preparing pre-filled drafts from one or multiple PaymentSchedule items
   (supporting both single-item and consolidated multi-row submissions).
3. Generating the Excel payment application form, uploading attachments to
   Feishu Approval, and creating the native approval instance idempotently.
4. Node-level status synchronization:
   - Confirming PaymentRecord + PaymentSchedule + PO.amount_paid as soon as
     finance completes the "办理付款并上传回单" node (even when the overall
     Feishu instance remains PENDING waiting for supplemental invoice upload).
   - Downloading and archiving bank payment receipts and supplemental invoices
     from timeline[].files into Mica local Document storage.
5. Reverse-linking existing Feishu approval instances to Mica schedules.
"""

from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import re
import time
import unicodedata
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import (
    Contract,
    ContractDocument,
    Document,
    DocumentTemplate,
    FeishuPaymentApproval,
    FeishuPaymentApprovalItem,
    FeishuPaymentStage,
    Invoice,
    InvoiceDocument,
    NotificationCategory,
    PaymentRecord,
    PaymentSchedule,
    PaymentStatus,
    POContractLink,
    POItem,
    PRFulfillmentLink,
    PurchaseOrder,
    PurchaseRequisition,
    ScheduleItemStatus,
    Supplier,
    User,
    new_uuid,
)
from app.services import documents as doc_svc
from app.services.document_templates import generate_payment_document
from app.services.feishu.client import FeishuClient, FeishuError
from app.services.feishu.pam_gateway import FeishuApprovalGatewayClient
from app.services.notifications import create_notification
from app.services.system_params import system_params

ApprovalClient = FeishuClient | FeishuApprovalGatewayClient


async def _make_approval_client(db: AsyncSession) -> ApprovalClient:
    """Resolve the active approval transport client, preserving ``FeishuClient`` mockability."""
    from app.services.feishu.pam_gateway import PARAM_PROVIDER

    provider = str(await system_params.get(db, PARAM_PROVIDER, "direct") or "direct").strip()
    if provider == "pam_gateway":
        return FeishuApprovalGatewayClient(db)
    return FeishuClient(db)


logger = logging.getLogger("mica.feishu.payment_approval")

# Known widget IDs for the standard Feishu payment approval form.
# All option values are resolved dynamically from GET /approvals/{code}.
WIDGET_REASON = "widget16510608596030001"
WIDGET_DEADLINE = "widget16510608918180001"
WIDGET_DETAILS = "widget16510609006710001"

WIDGET_DOMESTIC = "widget17235112554480001"
WIDGET_PROJECT = "widget16510609105290001"
WIDGET_FEE_ATTR = "widget17465242600010001"
WIDGET_ENTITY = "widget17210957953730001"
WIDGET_CONTRACT_NO = "widget17315541132970001"
WIDGET_AMOUNT = "widget16510609358260001"
WIDGET_PAYEE = "widget17210951829900001"
WIDGET_BANK = "widget17210951977130001"
WIDGET_ACCOUNT = "widget17210952118650001"
WIDGET_SWIFT = "widget17235120625480001"
WIDGET_ROUTING = "widget17235121359260001"
WIDGET_ADDRESS = "widget17235121600180001"
WIDGET_NOTES = "widget17210952294020001"
WIDGET_HAS_INVOICE = "widget17212697424590001"
WIDGET_PAYMENT_FORM = "widget16510609389860001"
WIDGET_CONTRACT_FILES = "widget17210941430010001"
WIDGET_INVOICE_FILES = "widget17210941396600001"
WIDGET_OTHER_FILES = "widget17235115944820001"

# Node IDs / keywords in the payment approval workflow.
PAY_NODE_IDS = frozenset(
    {
        "8832e68108f554fe492b8f1d7b0abc7c",
        "668f15133a44205b8cdf00fa8ca900a5",
    }
)
PAY_TIMELINE_NODE_KEYS = frozenset(
    {
        "HANDLER_97918_2224598",
        "HANDLER_834473_2318208",
    }
)
SUPPLEMENT_INVOICE_NODE_IDS = frozenset({"a2515a54f179d40f11247e8fac85cc6f"})
SUPPLEMENT_INVOICE_TIMELINE_NODE_KEYS = frozenset({"HANDLER_598145_2613492"})

TERMINAL_STAGES = frozenset(
    {
        FeishuPaymentStage.COMPLETED.value,
        FeishuPaymentStage.REJECTED.value,
        FeishuPaymentStage.CANCELED.value,
    }
)
ACTIVE_STAGES = frozenset(
    {
        FeishuPaymentStage.IN_REVIEW.value,
        FeishuPaymentStage.WAITING_PAPER.value,
        FeishuPaymentStage.FINANCE_REVIEW.value,
        FeishuPaymentStage.PAYING.value,
        FeishuPaymentStage.PAID_PENDING_INVOICE.value,
    }
)

_DEFINITION_CACHE_TTL_SECONDS = 600
_definition_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_contact_name_cache: dict[str, str] = {}
_instance_oid_uid_cache: dict[str, str] = {}


def clear_definition_cache() -> None:
    """Clear in-process caches (useful in unit tests)."""
    _definition_cache.clear()
    _contact_name_cache.clear()
    _instance_oid_uid_cache.clear()


@dataclass
class ParsedDefinition:
    approval_code: str
    approval_name: str
    status: str
    domestic_options: dict[str, str]  # text -> option.value
    fee_attr_options: dict[str, str]
    entity_options: dict[str, str]
    has_invoice_options: dict[str, str]
    currencies: list[str]
    selectable_nodes: list[dict[str, Any]]
    viewer_open_to_user_id: dict[str, str] = field(default_factory=dict)


def _extract_radio_options(widget: dict[str, Any]) -> dict[str, str]:
    opts = widget.get("option") or widget.get("options") or []
    result: dict[str, str] = {}
    if isinstance(opts, list):
        for opt in opts:
            if isinstance(opt, dict) and opt.get("text") and opt.get("value"):
                result[str(opt["text"])] = str(opt["value"])
    return result


def parse_approval_definition(approval_code: str, raw_data: dict[str, Any]) -> ParsedDefinition:
    form_raw = raw_data.get("form") or "[]"
    form_widgets: list[dict[str, Any]] = (
        json.loads(form_raw) if isinstance(form_raw, str) else list(form_raw)
    )

    children: list[dict[str, Any]] = []
    for w in form_widgets:
        if w.get("id") == WIDGET_DETAILS or w.get("type") == "fieldList":
            children = list(w.get("children") or [])
            break

    child_by_id = {str(c.get("id")): c for c in children if c.get("id")}
    child_by_name = {str(c.get("name")): c for c in children if c.get("name")}

    def _find_child(widget_id: str, fallback_name: str) -> dict[str, Any]:
        return child_by_id.get(widget_id) or child_by_name.get(fallback_name) or {}

    domestic_opts = _extract_radio_options(_find_child(WIDGET_DOMESTIC, "国内/国外采购"))
    fee_opts = _extract_radio_options(_find_child(WIDGET_FEE_ATTR, "费用归属"))
    entity_opts = _extract_radio_options(_find_child(WIDGET_ENTITY, "合同主体"))
    inv_opts = _extract_radio_options(_find_child(WIDGET_HAS_INVOICE, "本次提交是否包含发票"))

    amt_widget = _find_child(WIDGET_AMOUNT, "金额")
    amt_opt = amt_widget.get("option") or {}
    currencies = (
        list(amt_opt.get("currencyRange"))
        if isinstance(amt_opt, dict) and amt_opt.get("currencyRange")
        else ["CNY", "USD", "HKD"]
    )

    viewer_open_to_uid: dict[str, str] = {}
    for v in raw_data.get("viewers") or []:
        if isinstance(v, dict) and v.get("id") and v.get("user_id"):
            viewer_open_to_uid[str(v["id"])] = str(v["user_id"])

    selectable_nodes: list[dict[str, Any]] = []
    for node in raw_data.get("node_list") or []:
        if not node.get("need_approver"):
            continue
        candidate_open_ids: list[str] = []
        for rng in node.get("approver_chosen_range") or []:
            for oid in rng.get("approver_range_ids") or []:
                if oid and str(oid) not in candidate_open_ids:
                    candidate_open_ids.append(str(oid))
        selectable_nodes.append(
            {
                "node_id": str(node.get("node_id") or ""),
                "name": str(node.get("name") or ""),
                "node_type": str(node.get("node_type") or "AND"),
                "multi": bool(node.get("approver_chosen_multi", True)),
                "candidate_open_ids": candidate_open_ids,
            }
        )

    return ParsedDefinition(
        approval_code=approval_code,
        approval_name=str(raw_data.get("approval_name") or ""),
        status=str(raw_data.get("status") or ""),
        domestic_options=domestic_opts,
        fee_attr_options=fee_opts,
        entity_options=entity_opts,
        has_invoice_options=inv_opts,
        currencies=currencies,
        selectable_nodes=selectable_nodes,
        viewer_open_to_user_id=viewer_open_to_uid,
    )


async def _require_feishu_payment_config(db: AsyncSession) -> tuple[bool, bool, str]:
    enabled = bool(await system_params.get(db, "auth.feishu.enabled", False))
    workflow_enabled = bool(await system_params.get(db, "auth.feishu.payment_workflow", False))
    approval_code = str(await system_params.get(db, "auth.feishu.approval_code", "") or "").strip()
    return enabled, workflow_enabled, approval_code


async def fetch_parsed_definition(
    db: AsyncSession,
    *,
    client: ApprovalClient | None = None,
    refresh: bool = False,
) -> ParsedDefinition:
    enabled, workflow_enabled, approval_code = await _require_feishu_payment_config(db)
    if not enabled or not workflow_enabled:
        raise HTTPException(400, "feishu.payment_workflow_disabled")
    if not approval_code:
        raise HTTPException(400, "feishu.approval_code_missing")

    now = time.time()
    cached = _definition_cache.get(approval_code)
    if not refresh and cached and now - cached[0] < _DEFINITION_CACHE_TTL_SECONDS:
        return parse_approval_definition(approval_code, cached[1])

    owns_client = client is None
    feishu = client or await _make_approval_client(db)
    try:
        resp = await feishu.get_approval_definition(approval_code)
        raw_data = resp.get("data") or {}
        _definition_cache[approval_code] = (now, raw_data)
        return parse_approval_definition(approval_code, raw_data)
    except FeishuError as err:
        raise HTTPException(502, f"feishu.definition_fetch_failed: {err}") from err
    finally:
        if owns_client:
            await feishu.close()


async def _resolve_approver_labels(
    db: AsyncSession,
    open_ids: list[str],
    viewer_open_to_uid: dict[str, str],
    client: FeishuClient | None = None,
) -> tuple[dict[str, str], bool]:
    """Resolve Feishu open_ids to human-readable display names without requiring
    contact directory scope when Mica users or admin fallback labels cover them.
    """
    users = (await db.execute(select(User).where(User.is_active.is_(True)))).scalars().all()
    # Process built-in `admin` first so real named users always win on any shared Feishu ID.
    users_ordered = sorted(users, key=lambda u: (0 if u.username == "admin" else 1, u.username))
    by_open: dict[str, str] = {
        u.feishu_open_id: u.display_name for u in users_ordered if u.feishu_open_id
    }
    by_uid: dict[str, str] = {
        u.feishu_user_id: u.display_name for u in users_ordered if u.feishu_user_id
    }

    fallback_raw = await system_params.get(db, "feishu.payment_approver_labels", {})
    fallback_labels: dict[str, str] = (
        {str(k): str(v) for k, v in fallback_raw.items()} if isinstance(fallback_raw, dict) else {}
    )

    labels: dict[str, str] = {}
    unresolved: list[str] = []
    for oid in open_ids:
        uid = viewer_open_to_uid.get(oid)
        if oid in by_open:
            labels[oid] = by_open[oid]
        elif uid and uid in by_uid:
            labels[oid] = by_uid[uid]
        elif oid in fallback_labels:
            labels[oid] = fallback_labels[oid]
        elif uid and uid in fallback_labels:
            labels[oid] = fallback_labels[uid]
        elif oid in _contact_name_cache:
            labels[oid] = _contact_name_cache[oid]
        else:
            unresolved.append(oid)

    contact_api_available = True
    if (
        unresolved
        and client is not None
        and hasattr(client, "_request")
        and not isinstance(client, FeishuApprovalGatewayClient)
    ):
        # Probe direct contact API only when using FeishuClient; PAM Gateway open_ids are
        # scoped to a different Feishu app and cannot be queried with Mica's direct app.
        for oid in unresolved:
            try:
                data = await client._request(
                    "GET",
                    f"/open-apis/contact/v3/users/{oid}",
                    params={"user_id_type": "open_id"},
                )
                name = (data.get("data") or {}).get("user", {}).get("name")
                if name:
                    _contact_name_cache[oid] = str(name)
                    labels[oid] = str(name)
            except FeishuError as err:
                if err.code in (99991672, 99991679, 40003):
                    contact_api_available = False
                    break

    for oid in open_ids:
        if oid not in labels:
            uid = viewer_open_to_uid.get(oid)
            short_oid = f"{oid[:8]}…{oid[-4:]}" if len(oid) > 14 else oid
            labels[oid] = f"{short_oid} ({uid})" if uid else short_oid

    return labels, contact_api_available


async def _resolve_open_ids_from_recent_instances(
    approval_client: ApprovalClient,
    approval_code: str,
    unresolved_oids: list[str],
    *,
    max_scan_instances: int = 80,
) -> dict[str, tuple[str | None, str | None]]:
    """Best-effort lookup of ``open_id -> (user_id, display_name)`` from recent instances.

    Feishu's ``GET /open-apis/approval/v4/approvals/{code}`` only includes ``viewers``
    in its ``viewers`` array, so approvers who are in ``approver_chosen_range`` but
    not in ``viewers`` lack ``user_id`` in the definition payload. Under PAM Gateway,
    their ``open_id`` belongs to the gateway app and cannot be queried on the direct
    app's contact API; scanning recent approval instances recovers their tenant-wide
    ``user_id`` (and ``requester_display_name`` if they initiated any instance).
    """
    remaining = {oid for oid in unresolved_oids if oid and oid not in _instance_oid_uid_cache}
    if not remaining:
        return {}

    resolved: dict[str, tuple[str | None, str | None]] = {}
    now_ms = int(time.time() * 1000)
    start_ms = now_ms - 180 * 24 * 3600 * 1000
    try:
        resp = await approval_client.list_approval_instances(
            approval_code,
            start_time_ms=start_ms,
            end_time_ms=now_ms,
            page_size=min(max_scan_instances, 100),
        )
    except Exception:
        return resolved

    if not isinstance(resp, dict):
        return resolved

    codes = list((resp.get("data") or {}).get("instance_code_list") or [])[:max_scan_instances]
    if not codes:
        return resolved

    sem = asyncio.Semaphore(8)

    async def _scan_one(code: str) -> None:
        if not remaining:
            return
        async with sem:
            if not remaining:
                return
            try:
                iresp = await approval_client.get_approval_instance(code)
            except Exception:
                return
            if not isinstance(iresp, dict):
                return
            inst = iresp.get("data") or {}
            req_oid = str(inst.get("open_id") or "")
            req_uid = str(inst.get("user_id") or "") or None
            req_name = str(inst.get("requester_display_name") or "").strip() or None
            if req_oid in remaining and (req_uid or req_name):
                resolved[req_oid] = (req_uid, req_name)
                if req_uid:
                    _instance_oid_uid_cache[req_oid] = req_uid
                remaining.discard(req_oid)
            for item in list(inst.get("task_list") or []) + list(inst.get("timeline") or []):
                toid = str(item.get("open_id") or "")
                tuid = str(item.get("user_id") or "") or None
                if toid in remaining and tuid:
                    resolved[toid] = (tuid, None)
                    _instance_oid_uid_cache[toid] = tuid
                    remaining.discard(toid)

    # Scan in small waves so we stop as soon as all missing open_ids are resolved.
    for idx in range(0, len(codes), 16):
        if not remaining:
            break
        await asyncio.gather(*(_scan_one(c) for c in codes[idx : idx + 16]))

    return resolved


async def get_payment_approval_metadata(
    db: AsyncSession,
    actor: User,
    *,
    refresh: bool = False,
) -> dict[str, Any]:
    enabled, workflow_enabled, approval_code = await _require_feishu_payment_config(db)
    if not enabled or not workflow_enabled or not approval_code:
        return {
            "enabled": False,
            "approval_code": approval_code,
            "approval_name": "",
            "entities": [],
            "currencies": ["CNY", "USD", "HKD"],
            "selectable_nodes": [],
            "default_approvers": {},
            "initiator_bound": bool(actor.feishu_user_id or actor.feishu_open_id),
            "contact_api_available": False,
            "has_payment_form_template": False,
        }

    feishu = await _make_approval_client(db)
    # In pam_gateway mode, open_ids belong to the gateway's Feishu app, so Mica's
    # direct FeishuClient cannot look them up by open_id (would fail with 400 cross-app).
    contact_client = None if isinstance(feishu, FeishuApprovalGatewayClient) else feishu
    try:
        parsed = await fetch_parsed_definition(db, client=feishu, refresh=refresh)
        all_oids: list[str] = []
        for node in parsed.selectable_nodes:
            for oid in node["candidate_open_ids"]:
                if oid not in all_oids:
                    all_oids.append(oid)

        open_to_uid = dict(parsed.viewer_open_to_user_id)
        for oid, uid in _instance_oid_uid_cache.items():
            open_to_uid.setdefault(oid, uid)

        labels, contact_ok = await _resolve_approver_labels(
            db, all_oids, open_to_uid, client=contact_client
        )

        # If any candidate still fell back to a raw ou_... label (e.g., approver not in
        # template viewers under PAM Gateway), resolve user_id from recent instances and re-resolve.
        unresolved_oids = [
            oid
            for oid in all_oids
            if oid not in open_to_uid and labels.get(oid, "").startswith("ou_")
        ]
        if unresolved_oids:
            recovered = await _resolve_open_ids_from_recent_instances(
                feishu, parsed.approval_code, unresolved_oids
            )
            if recovered:
                for oid, (uid, disp_name) in recovered.items():
                    if uid:
                        open_to_uid[oid] = uid
                    if disp_name:
                        _contact_name_cache.setdefault(oid, disp_name)
                labels, contact_ok = await _resolve_approver_labels(
                    db, all_oids, open_to_uid, client=contact_client
                )

        # Recommend defaults from this user's most recent Mica-initiated approval.
        last_approval = (
            await db.execute(
                select(FeishuPaymentApproval)
                .where(
                    FeishuPaymentApproval.initiator_id == actor.id,
                    FeishuPaymentApproval.source == "mica",
                )
                .order_by(FeishuPaymentApproval.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

        candidate_sets: dict[str, set[str]] = {
            node["node_id"]: set(node["candidate_open_ids"]) for node in parsed.selectable_nodes
        }
        uid_to_open: dict[str, str] = {uid: oid for oid, uid in open_to_uid.items() if uid and oid}

        default_approvers: dict[str, list[str]] = {}
        if last_approval and isinstance(last_approval.approvers_json, dict):
            for k, v in last_approval.approvers_json.items():
                nid = str(k)
                valid_set = candidate_sets.get(nid, set())
                if isinstance(v, list) and valid_set:
                    kept = [str(x) for x in v if str(x) in valid_set]
                    if kept:
                        default_approvers[nid] = kept

        # Fill default management approvers from system_parameters if not already set.
        # Entries may be app-scoped open_ids (ou_...) OR tenant-wide Feishu user_ids;
        # user_ids are automatically translated into the active provider's open_id.
        default_mgmt_raw = await system_params.get(db, "feishu.payment_default_mgmt_approvers", [])
        default_mgmt = (
            [str(x).strip() for x in default_mgmt_raw if str(x).strip()]
            if isinstance(default_mgmt_raw, list)
            else []
        )

        nodes_out: list[dict[str, Any]] = []
        for node in parsed.selectable_nodes:
            nid = node["node_id"]
            if nid not in default_approvers and "管理" in node["name"] and default_mgmt:
                valid_mgmt: list[str] = []
                for entry in default_mgmt:
                    resolved_oid = (
                        entry if entry in node["candidate_open_ids"] else uid_to_open.get(entry, "")
                    )
                    if (
                        resolved_oid
                        and resolved_oid in node["candidate_open_ids"]
                        and resolved_oid not in valid_mgmt
                    ):
                        valid_mgmt.append(resolved_oid)
                if valid_mgmt:
                    default_approvers[nid] = valid_mgmt
            nodes_out.append(
                {
                    "node_id": nid,
                    "name": node["name"],
                    "node_type": node["node_type"],
                    "multi": node["multi"],
                    "candidates": [
                        {
                            "open_id": oid,
                            "user_id": open_to_uid.get(oid),
                            "name": labels.get(oid, oid),
                        }
                        for oid in node["candidate_open_ids"]
                    ],
                }
            )

        tpl = (
            await db.execute(
                select(DocumentTemplate).where(DocumentTemplate.code == "finance_payment_form")
            )
        ).scalar_one_or_none()

        return {
            "enabled": True,
            "approval_code": parsed.approval_code,
            "approval_name": parsed.approval_name,
            "entities": list(parsed.entity_options.keys()),
            "currencies": parsed.currencies,
            "selectable_nodes": nodes_out,
            "default_approvers": default_approvers,
            "initiator_bound": bool(actor.feishu_user_id or actor.feishu_open_id),
            "contact_api_available": contact_ok,
            "has_payment_form_template": bool(tpl and tpl.template_document_id),
        }
    finally:
        if contact_client is not None and contact_client is not feishu:
            await contact_client.close()
        await feishu.close()


async def _find_primary_pr_safe(db: AsyncSession, po: PurchaseOrder) -> PurchaseRequisition | None:
    """Resolve the originating PR for a PO without assuming complex join aliases."""
    if po.pr_id:
        pr = (
            await db.execute(
                select(PurchaseRequisition)
                .where(PurchaseRequisition.id == po.pr_id)
                .options(selectinload(PurchaseRequisition.cost_center))
            )
        ).scalar_one_or_none()
        if pr:
            return pr

    from app.models import PRItem

    pr_id = (
        await db.execute(
            select(PRItem.pr_id)
            .join(PRFulfillmentLink, PRFulfillmentLink.pr_item_id == PRItem.id)
            .join(POItem, POItem.id == PRFulfillmentLink.po_item_id)
            .where(POItem.po_id == po.id)
            .limit(1)
        )
    ).scalar_one_or_none()
    if pr_id:
        return (
            await db.execute(
                select(PurchaseRequisition)
                .where(PurchaseRequisition.id == pr_id)
                .options(selectinload(PurchaseRequisition.cost_center))
            )
        ).scalar_one_or_none()
    return None


async def _load_schedule_context(
    db: AsyncSession, schedule_id: UUID
) -> tuple[PaymentSchedule, Contract | None, PurchaseOrder | None, Supplier | None, str]:
    schedule = (
        await db.execute(
            select(PaymentSchedule)
            .where(PaymentSchedule.id == schedule_id)
            .options(
                selectinload(PaymentSchedule.contract).selectinload(Contract.company),
                selectinload(PaymentSchedule.contract).selectinload(Contract.supplier),
                selectinload(PaymentSchedule.contract).selectinload(Contract.cost_center),
                selectinload(PaymentSchedule.contract).selectinload(Contract.po),
            )
        )
    ).scalar_one_or_none()
    if schedule is None:
        raise HTTPException(404, "schedule_item.not_found")

    contract = schedule.contract
    po_id = contract.po_id if contract is not None else schedule.po_id
    po: PurchaseOrder | None = None
    if po_id is not None:
        po = (
            await db.execute(
                select(PurchaseOrder)
                .where(PurchaseOrder.id == po_id)
                .options(
                    selectinload(PurchaseOrder.supplier),
                    selectinload(PurchaseOrder.company),
                )
            )
        ).scalar_one_or_none()
        if po is None:
            raise HTTPException(404, "po.not_found")
    elif contract is None:
        raise HTTPException(400, "schedule_item.missing_parent")

    if contract is None and po is not None:
        # Check POContractLink if schedule was attached to PO directly.
        link = (
            await db.execute(
                select(POContractLink)
                .where(POContractLink.po_id == po.id)
                .options(
                    selectinload(POContractLink.contract).selectinload(Contract.company),
                    selectinload(POContractLink.contract).selectinload(Contract.supplier),
                    selectinload(POContractLink.contract).selectinload(Contract.cost_center),
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        if link:
            contract = link.contract

    supplier = (contract.supplier if contract else None) or (po.supplier if po else None)
    company = (contract.company if contract else None) or (po.company if po else None)
    company_name = (company.name_zh or company.name_en or "") if company else ""
    return schedule, contract, po, supplier, company_name


async def prepare_payment_approval_draft(
    db: AsyncSession,
    actor: User,
    schedule_ids: list[UUID],
) -> dict[str, Any]:
    if not schedule_ids:
        raise HTTPException(400, "feishu.no_schedules_selected")

    # Deduplicate preserving caller order.
    unique_ids: list[UUID] = list(dict.fromkeys(schedule_ids))

    metadata = await get_payment_approval_metadata(db, actor)
    if not metadata["enabled"]:
        raise HTTPException(400, "feishu.payment_workflow_disabled")
    supported_entities = set(metadata["entities"])
    supported_currencies = set(metadata["currencies"])

    # Check if any selected schedule already has an active Feishu approval.
    existing_rows = (
        (
            await db.execute(
                select(FeishuPaymentApprovalItem)
                .join(FeishuPaymentApproval)
                .where(
                    FeishuPaymentApprovalItem.payment_schedule_id.in_(unique_ids),
                    FeishuPaymentApproval.business_stage.in_(list(ACTIVE_STAGES)),
                )
                .options(selectinload(FeishuPaymentApprovalItem.approval))
            )
        )
        .scalars()
        .all()
    )
    active_by_schedule: dict[UUID, FeishuPaymentApproval] = {
        row.payment_schedule_id: row.approval
        for row in existing_rows
        if row.payment_schedule_id is not None
    }

    items_out: list[dict[str, Any]] = []
    reason_lines: list[str] = []
    earliest_date: date | None = None

    for idx, sid in enumerate(unique_ids):
        schedule, contract, po, supplier, company_name = await _load_schedule_context(db, sid)
        pr = await _find_primary_pr_safe(db, po) if po is not None else None

        currency = (
            (contract.currency if contract else None) or (po.currency if po else None) or "CNY"
        )
        amount = (
            schedule.actual_amount
            if schedule.actual_amount is not None
            else (
                schedule.confirmed_amount
                if schedule.confirmed_amount is not None
                else schedule.planned_amount
            )
        )
        project_name = (
            pr.title
            if pr and pr.title
            else (
                contract.title
                if contract and contract.title
                else (po.po_number if po else schedule.label)
            )
        )
        cc_obj = (pr.cost_center if pr and pr.cost_center else None) or (
            contract.cost_center if contract and contract.cost_center else None
        )
        is_rd = bool(
            cc_obj and ("HPC" in (cc_obj.code or "").upper() or "研发" in (cc_obj.label_zh or ""))
        )
        is_foreign = currency.upper() != "CNY"

        # Load contract documents.
        contract_docs_out: list[dict[str, Any]] = []
        if contract is not None:
            cdoc_rows = (
                (
                    await db.execute(
                        select(Document)
                        .join(ContractDocument, ContractDocument.document_id == Document.id)
                        .where(
                            ContractDocument.contract_id == contract.id,
                            Document.deleted_at.is_(None),
                        )
                        .order_by(ContractDocument.created_at.desc())
                    )
                )
                .scalars()
                .all()
            )
            for doc in cdoc_rows:
                contract_docs_out.append(
                    {
                        "document_id": str(doc.id),
                        "filename": doc.original_filename,
                        "content_type": doc.content_type,
                        "file_size": doc.file_size,
                    }
                )

        # Load candidate invoices (schedule's linked invoice first, then supplier's recent invoices).
        invoice_candidates: list[dict[str, Any]] = []
        seen_inv_ids: set[UUID] = set()
        if schedule.invoice_id:
            inv = (
                await db.execute(select(Invoice).where(Invoice.id == schedule.invoice_id))
            ).scalar_one_or_none()
            if inv and inv.status != "cancelled":
                seen_inv_ids.add(inv.id)
                invoice_candidates.append(await _serialize_invoice_candidate(db, inv))

        if supplier is not None:
            recent_invs = (
                (
                    await db.execute(
                        select(Invoice)
                        .where(
                            Invoice.supplier_id == supplier.id,
                            Invoice.status != "cancelled",
                        )
                        .order_by(Invoice.created_at.desc())
                        .limit(10)
                    )
                )
                .scalars()
                .all()
            )
            for inv in recent_invs:
                if inv.id not in seen_inv_ids:
                    seen_inv_ids.add(inv.id)
                    invoice_candidates.append(await _serialize_invoice_candidate(db, inv))

        default_invoice_id = str(schedule.invoice_id) if schedule.invoice_id else None
        default_invoice_doc_ids: list[str] = []
        if default_invoice_id:
            for ic in invoice_candidates:
                if ic["invoice_id"] == default_invoice_id:
                    default_invoice_doc_ids = [d["document_id"] for d in ic["documents"]]
                    break

        has_invoice_default = bool(
            default_invoice_doc_ids or (supplier and supplier.default_invoice_timing == "prepaid")
        )

        prefix = (
            f"{pr.pr_number}："
            if pr
            else (
                f"{po.po_number}："
                if po
                else f"{schedule.bill_number or (contract.contract_number if contract else '')}："
            )
        )
        line_reason = f"{prefix}{project_name}，本次为第 {schedule.installment_no} 期（{schedule.label}）付款。"
        reason_lines.append(f"{idx + 1}、{line_reason}" if len(unique_ids) > 1 else line_reason)

        if schedule.planned_date and (
            earliest_date is None or schedule.planned_date < earliest_date
        ):
            earliest_date = schedule.planned_date

        warnings: list[str] = []
        active_appr = active_by_schedule.get(sid)
        if active_appr:
            warnings.append(
                f"active_approval:{active_appr.serial_number or active_appr.instance_code}"
            )
        if schedule.status == ScheduleItemStatus.PAID.value:
            warnings.append("already_paid")
        if company_name and company_name not in supported_entities:
            warnings.append(f"unsupported_entity:{company_name}")
        if currency not in supported_currencies:
            warnings.append(f"unsupported_currency:{currency}")
        if not contract_docs_out:
            warnings.append("missing_contract_attachment")
        if supplier and not (supplier.payee_bank and supplier.payee_bank_account):
            warnings.append("missing_bank_info")

        # For recurring bills with a per-period bill_number, use bill_number as the finance
        # contract/tracking code while keeping the parent framework contract_id linked.
        finance_tracking_no = schedule.bill_number or (contract.contract_number if contract else "")

        items_out.append(
            {
                "schedule_id": str(schedule.id),
                "installment_no": schedule.installment_no,
                "schedule_label": schedule.label,
                "schedule_status": schedule.status,
                "contract_id": str(contract.id) if contract else None,
                "contract_number": finance_tracking_no,
                "bill_number": schedule.bill_number,
                "po_id": str(po.id) if po else None,
                "po_number": po.po_number if po else None,
                "pr_number": pr.pr_number if pr else None,
                "is_foreign": is_foreign,
                "project_name": project_name,
                "fee_attribution": "rd" if is_rd else "non_rd",
                "contract_entity": company_name if company_name in supported_entities else "",
                "raw_company_name": company_name,
                "entity_supported": company_name in supported_entities,
                "amount": str(amount),
                "currency": currency,
                "currency_supported": currency in supported_currencies,
                "supplier_id": str(supplier.id) if supplier else None,
                "payee_name": (supplier.payee_name or supplier.name) if supplier else "",
                "payee_bank": (supplier.payee_bank or "") if supplier else "",
                "payee_bank_account": (supplier.payee_bank_account or "") if supplier else "",
                "swift": "",
                "routing_number": "",
                "address": "",
                "notes": schedule.notes or "",
                "has_invoice": has_invoice_default,
                "auto_generate_payment_form": metadata["has_payment_form_template"],
                "contract_documents": contract_docs_out,
                "default_contract_document_ids": [d["document_id"] for d in contract_docs_out],
                "invoice_candidates": invoice_candidates,
                "default_invoice_id": default_invoice_id,
                "default_invoice_document_ids": default_invoice_doc_ids,
                "active_approval_id": str(active_appr.id) if active_appr else None,
                "warnings": warnings,
            }
        )

    return {
        "metadata": metadata,
        "reason": "\n".join(reason_lines),
        "payment_deadline": (earliest_date or date.today()).isoformat(),
        "items": items_out,
    }


async def _serialize_invoice_candidate(db: AsyncSession, inv: Invoice) -> dict[str, Any]:
    idocs = (
        (
            await db.execute(
                select(InvoiceDocument)
                .where(InvoiceDocument.invoice_id == inv.id)
                .options(selectinload(InvoiceDocument.document))
            )
        )
        .scalars()
        .all()
    )
    docs = [
        {
            "document_id": str(d.document.id),
            "filename": d.document.original_filename,
            "content_type": d.document.content_type,
            "file_size": d.document.file_size,
        }
        for d in idocs
        if d.document and d.document.deleted_at is None
    ]
    return {
        "invoice_id": str(inv.id),
        "invoice_number": inv.invoice_number,
        "internal_number": inv.internal_number,
        "total_amount": str(inv.total_amount),
        "currency": inv.currency,
        "invoice_date": inv.invoice_date.isoformat() if inv.invoice_date else None,
        "documents": docs,
    }


def _parse_iso_date(raw: str | None) -> date | None:
    if not raw:
        return None
    text = str(raw).strip()[:10]
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _parse_positive_decimal(raw: Any) -> Decimal | None:
    if raw is None or raw == "":
        return None
    try:
        val = Decimal(str(raw).replace(",", "").strip())
        return val if val > 0 else None
    except Exception:
        return None


def _pick_invoice_number(extracted_num: str | None, filename: str, doc_id: UUID) -> str:
    """Prefer a complete 20-digit Chinese e-invoice number when present in filename or OCR."""
    ext = re.sub(r"\s+", "", extracted_num or "")
    fn_20 = re.search(r"(?<!\d)(\d{20})(?!\d)", filename or "")
    if fn_20:
        full_20 = fn_20.group(1)
        if not ext or full_20.startswith(ext) or len(ext) < 20:
            return full_20
    if ext:
        return ext[:64]
    return f"FEISHU-{doc_id.hex[:10].upper()}"


async def _auto_ingest_invoice_documents(
    db: AsyncSession,
    actor: User,
    *,
    supplier_id: UUID,
    currency: str,
    project_name: str,
    doc_ids: list[UUID],
    po_id: UUID | None = None,
    contract_id: UUID | None = None,
    notes_hint: str | None = None,
) -> Invoice | None:
    """Auto-extract uploaded invoice PDF/image into a formal Mica Invoice record (idempotent).

    Returns None when the amounts or the date cannot be read reliably. The payment then
    stays listed as waiting for its invoice, and a person records it from the document.
    """
    from app.services import flow as flow_svc
    from app.services.invoice_extract import extract_invoice

    if not doc_ids:
        return None

    docs = (
        (
            await db.execute(
                select(Document).where(Document.id.in_(doc_ids), Document.deleted_at.is_(None))
            )
        )
        .scalars()
        .all()
    )
    if not docs:
        return None
    doc_by_id = {d.id: d for d in docs}
    ordered_docs = [doc_by_id[did] for did in doc_ids if did in doc_by_id]
    first_doc = ordered_docs[0]

    extracted = None
    try:
        raw_bytes = await doc_svc.read_document_bytes(first_doc)
        extracted = await extract_invoice(
            db,
            actor,
            raw_bytes,
            first_doc.content_type or "application/pdf",
            first_doc.original_filename or "",
        )
    except Exception:
        logger.warning(
            "feishu: auto invoice extraction failed for doc=%s; falling back to metadata",
            first_doc.id,
            exc_info=True,
        )

    inv_number = _pick_invoice_number(
        extracted.invoice_number if extracted else None,
        first_doc.original_filename or "",
        first_doc.id,
    )

    # Deduplicate by (supplier_id, invoice_number): reuse existing invoice if already present.
    existing = (
        await db.execute(
            select(Invoice).where(
                Invoice.supplier_id == supplier_id,
                Invoice.invoice_number == inv_number,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        existing_doc_ids = set(
            (
                await db.execute(
                    select(InvoiceDocument.document_id).where(
                        InvoiceDocument.invoice_id == existing.id
                    )
                )
            )
            .scalars()
            .all()
        )
        next_order = len(existing_doc_ids)
        for d in ordered_docs:
            if d.id not in existing_doc_ids:
                db.add(
                    InvoiceDocument(
                        invoice_id=existing.id,
                        document_id=d.id,
                        role="invoice",
                        display_order=next_order,
                    )
                )
                next_order += 1
        await db.commit()
        return existing

    inv_date = _parse_iso_date(extracted.invoice_date if extracted else None)
    tax_number = (
        extracted.seller_tax_id.strip()
        if extracted and extracted.seller_tax_id and extracted.seller_tax_id.strip()
        else None
    )

    ext_sub = _parse_positive_decimal(extracted.subtotal if extracted else None)
    ext_tax = _parse_positive_decimal(extracted.tax_amount if extracted else None)
    ext_total = _parse_positive_decimal(extracted.total_amount if extracted else None)

    # Never record a tax-inclusive total as the amount before tax, or the payment as the
    # invoice. A tax of 0 may be real or unread, so that needs a person too.
    if (
        inv_date is None
        or ext_sub is None
        or ext_tax is None
        or (ext_total is not None and abs((ext_sub + ext_tax) - ext_total) > Decimal("0.05"))
    ):
        logger.info("feishu: invoice doc=%s left for manual entry", first_doc.id)
        return None
    line_unit_price = ext_sub
    line_tax = ext_tax

    clean_item_name = (project_name or first_doc.original_filename or inv_number)[:250]
    line_qty = Decimal("1")
    line_type = "service" if po_id is None else "product"
    matched_po_item_id: UUID | None = None

    # When the linked PO has a single line item, link it. Its quantity is known only if
    # the invoice is for the whole line. A deposit or final payment covers an unknown
    # quantity, so it is a note, which does not count as invoiced goods.
    if po_id is not None:
        po_items = (await db.execute(select(POItem).where(POItem.po_id == po_id))).scalars().all()
        if len(po_items) == 1:
            single = po_items[0]
            matched_po_item_id = single.id
            clean_item_name = (single.item_name or clean_item_name)[:250]
            ordered = single.qty * single.unit_price
            if single.qty > 0 and any(
                abs(amount - ordered) <= Decimal("0.05") for amount in (ext_sub, ext_sub + ext_tax)
            ):
                line_qty = single.qty
                line_unit_price = (ext_sub / single.qty).quantize(Decimal("1e-12"))
            else:
                line_type = "note"

    invoice, _validations = await flow_svc.create_invoice(
        db,
        actor,
        supplier_id=supplier_id,
        invoice_number=inv_number,
        invoice_date=inv_date,
        lines_in=[
            {
                "line_type": line_type,
                "po_item_id": matched_po_item_id,
                "item_name": clean_item_name,
                "qty": line_qty,
                "unit_price": line_unit_price,
                "tax_amount": line_tax,
            }
        ],
        tax_number=tax_number,
        notes=notes_hint,
        attachment_document_ids=[d.id for d in ordered_docs],
        contract_id=contract_id,
        currency=currency,
    )
    if currency and invoice.currency != currency:
        invoice.currency = currency
        await db.commit()
    return invoice


async def _upload_mica_document_to_feishu(
    db: AsyncSession,
    feishu: ApprovalClient,
    doc_id: UUID,
) -> str:
    doc = await db.get(Document, doc_id)
    if doc is None or doc.deleted_at is not None:
        raise HTTPException(404, f"document.not_found:{doc_id}")
    raw_bytes = await doc_svc.read_document_bytes(doc)
    uploaded = await feishu.upload_approval_file(
        filename=doc.original_filename,
        content=raw_bytes,
        file_type="attachment",
        content_type=doc.content_type or "application/octet-stream",
    )
    code = uploaded.get("code")
    if not code:
        raise FeishuError("feishu.upload_empty_code")
    return str(code)


async def _allocate_payment_number(db: AsyncSession, prefix_label: str) -> str:
    # Keep total length <= 64 chars (column limit) even if contract_number is long.
    safe_label = (prefix_label or "PAY").strip()[:55] or "PAY"
    prefix = f"PAY-{safe_label}-"
    existing_numbers = await db.scalars(
        select(PaymentRecord.payment_number).where(
            PaymentRecord.payment_number.startswith(prefix, autoescape=True)
        )
    )
    suffixes = (number[len(prefix) :] for number in existing_numbers)
    next_number = (
        max(
            (int(s) for s in suffixes if s.isascii() and s.isdecimal()),
            default=0,
        )
        + 1
    )
    return f"{prefix}{next_number:03d}"


def _format_mica_initiated_reason(reason: str, actor: User) -> str:
    """Append a clear Mica origin footnote onto Feishu approval reasons (idempotent)."""
    base = reason.strip()
    if "由 Mica 采购管理系统" in base:
        return base
    actor_label = (actor.display_name or actor.username or "").strip()
    tag = (
        f"（由 Mica 采购管理系统为用户 {actor_label} 自动发起）"
        if actor_label
        else "（由 Mica 采购管理系统自动发起）"
    )
    return f"{base}\n{tag}" if base else tag


def build_feishu_form_payload(
    parsed_def: ParsedDefinition,
    *,
    reason: str,
    payment_deadline: date,
    rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Build the exact Feishu Approval v4 form widget array for submission."""
    domestic_yes = parsed_def.domestic_options.get("国内采购")
    domestic_no = parsed_def.domestic_options.get("国外采购")
    fee_rd = parsed_def.fee_attr_options.get("研发")
    fee_non_rd = parsed_def.fee_attr_options.get("非研发")
    inv_yes = parsed_def.has_invoice_options.get("包含")
    inv_no = parsed_def.has_invoice_options.get("不包含，付款后再补充")

    detail_rows: list[list[dict[str, Any]]] = []
    for r in rows:
        is_foreign = bool(r["is_foreign"])
        dom_val = domestic_no if is_foreign else domestic_yes
        if not dom_val:
            raise HTTPException(400, "feishu.definition_option_missing:domestic")

        fee_val = fee_rd if r["fee_attribution"] == "rd" else fee_non_rd
        if not fee_val:
            raise HTTPException(400, "feishu.definition_option_missing:fee_attribution")

        entity_text = str(r["contract_entity"])
        entity_val = parsed_def.entity_options.get(entity_text)
        if not entity_val:
            raise HTTPException(400, f"feishu.unsupported_contract_entity:{entity_text}")

        has_invoice = bool(r["has_invoice"])
        inv_opt_val = inv_yes if has_invoice else inv_no
        if not inv_opt_val:
            raise HTTPException(400, "feishu.definition_option_missing:has_invoice")

        row_widgets: list[dict[str, Any]] = [
            {"id": WIDGET_DOMESTIC, "type": "radioV2", "value": dom_val},
            {"id": WIDGET_PROJECT, "type": "input", "value": str(r["project_name"])},
            {"id": WIDGET_FEE_ATTR, "type": "radioV2", "value": fee_val},
            {"id": WIDGET_ENTITY, "type": "radioV2", "value": entity_val},
            {
                "id": WIDGET_AMOUNT,
                "type": "amount",
                "value": float(Decimal(str(r["amount"]))),
                "currency": str(r["currency"]),
            },
            {"id": WIDGET_HAS_INVOICE, "type": "radioV2", "value": inv_opt_val},
            {
                "id": WIDGET_PAYMENT_FORM,
                "type": "attachmentV2",
                "value": list(r["payment_form_file_codes"]),
            },
            {
                "id": WIDGET_CONTRACT_FILES,
                "type": "attachmentV2",
                "value": list(r["contract_file_codes"]),
            },
        ]

        if r.get("contract_number"):
            row_widgets.append(
                {
                    "id": WIDGET_CONTRACT_NO,
                    "type": "input",
                    "value": str(r["contract_number"]),
                }
            )
        if r.get("payee_name"):
            row_widgets.append({"id": WIDGET_PAYEE, "type": "input", "value": str(r["payee_name"])})
        if r.get("payee_bank"):
            row_widgets.append({"id": WIDGET_BANK, "type": "input", "value": str(r["payee_bank"])})
        if r.get("payee_bank_account"):
            row_widgets.append(
                {
                    "id": WIDGET_ACCOUNT,
                    "type": "input",
                    "value": str(r["payee_bank_account"]),
                }
            )
        if is_foreign:
            if r.get("swift"):
                row_widgets.append({"id": WIDGET_SWIFT, "type": "input", "value": str(r["swift"])})
            if r.get("routing_number"):
                row_widgets.append(
                    {
                        "id": WIDGET_ROUTING,
                        "type": "input",
                        "value": str(r["routing_number"]),
                    }
                )
            if r.get("address"):
                row_widgets.append(
                    {"id": WIDGET_ADDRESS, "type": "input", "value": str(r["address"])}
                )
        if r.get("notes"):
            row_widgets.append({"id": WIDGET_NOTES, "type": "input", "value": str(r["notes"])})
        if has_invoice:
            row_widgets.append(
                {
                    "id": WIDGET_INVOICE_FILES,
                    "type": "attachmentV2",
                    "value": list(r["invoice_file_codes"]),
                }
            )
        if r.get("other_file_codes"):
            row_widgets.append(
                {
                    "id": WIDGET_OTHER_FILES,
                    "type": "attachmentV2",
                    "value": list(r["other_file_codes"]),
                }
            )

        detail_rows.append(row_widgets)

    return [
        {"id": WIDGET_REASON, "type": "textarea", "value": reason},
        {
            "id": WIDGET_DEADLINE,
            "type": "date",
            "value": f"{payment_deadline.isoformat()}T00:00:00+08:00",
        },
        {"id": WIDGET_DETAILS, "type": "fieldList", "value": detail_rows},
    ]


async def _find_orphan_remote_approval_for_rows(
    feishu: ApprovalClient,
    approval_code: str,
    *,
    tracking_numbers: set[str],
    idempotency_uuid: str,
) -> dict[str, Any] | None:
    """Detect whether an active (PENDING) remote Feishu instance already exists for
    these tracking/bill numbers or idempotency UUID (e.g. a previous partial failure
    where Feishu created the instance but Mica failed before committing to DB).
    """
    if not tracking_numbers and not idempotency_uuid:
        return None
    now_ms = int(time.time() * 1000)
    start_ms = now_ms - 14 * 24 * 3600 * 1000
    try:
        resp = await feishu.list_approval_instances(
            approval_code,
            start_time_ms=start_ms,
            end_time_ms=now_ms,
            page_size=40,
        )
    except Exception:
        return None
    if not isinstance(resp, dict):
        return None
    codes = list((resp.get("data") or {}).get("instance_code_list") or [])
    if not codes:
        return None

    for code in reversed(codes[-25:]):
        try:
            iresp = await feishu.get_approval_instance(code)
        except Exception:
            continue
        if not isinstance(iresp, dict):
            continue
        inst = iresp.get("data") or {}
        if not isinstance(inst, dict):
            continue
        if str(inst.get("status") or "").upper() != "PENDING":
            continue
        if idempotency_uuid and str(inst.get("uuid") or "") == idempotency_uuid:
            return inst
        if tracking_numbers:
            try:
                form = json.loads(inst.get("form") or "[]")
            except Exception:
                form = []
            for w in form:
                if w.get("id") == WIDGET_DETAILS:
                    for row in w.get("value") or []:
                        for f in row if isinstance(row, list) else []:
                            if (
                                isinstance(f, dict)
                                and f.get("id") == WIDGET_CONTRACT_NO
                                and str(f.get("value") or "").strip() in tracking_numbers
                            ):
                                return inst
    return None


async def submit_payment_approval(
    db: AsyncSession,
    actor: User,
    *,
    reason: str,
    payment_deadline: date,
    node_approvers: dict[str, list[str]],
    items: list[dict[str, Any]],
    idempotency_key: str | None = None,
) -> FeishuPaymentApproval:
    if not items:
        raise HTTPException(400, "feishu.no_schedules_selected")
    if not (actor.feishu_user_id or actor.feishu_open_id):
        raise HTTPException(400, "feishu.initiator_not_bound")

    clean_idem = (idempotency_key or "").strip() or None
    if clean_idem:
        dup_by_idem = (
            await db.execute(
                select(FeishuPaymentApproval).where(
                    FeishuPaymentApproval.idempotency_uuid == clean_idem
                )
            )
        ).scalar_one_or_none()
        if dup_by_idem is not None:
            return await get_feishu_approval_by_id(db, dup_by_idem.id)

    for item in items:
        if not item.get("has_invoice") and (
            item.get("invoice_id") or item.get("invoice_document_ids")
        ):
            raise HTTPException(400, "feishu.invoice_marked_as_later")

    feishu = await _make_approval_client(db)
    try:
        parsed_def = await fetch_parsed_definition(db, client=feishu)

        # Validate every initiator-selected approval node has valid candidate approvers.
        node_approver_open_id_list: list[dict[str, Any]] = []
        for node in parsed_def.selectable_nodes:
            nid = node["node_id"]
            candidate_set = set(node["candidate_open_ids"])
            chosen = [oid for oid in (node_approvers.get(nid) or []) if oid]
            if not chosen:
                raise HTTPException(400, f"feishu.approver_required:{node['name']}")
            invalid = [oid for oid in chosen if oid not in candidate_set]
            if invalid:
                raise HTTPException(400, f"feishu.approver_invalid:{node['name']}")
            node_approver_open_id_list.append({"key": nid, "value": chosen})

        # Lock and validate every schedule row before uploading anything.
        schedule_ids = [UUID(str(item["schedule_id"])) for item in items]
        if len(set(schedule_ids)) != len(schedule_ids):
            raise HTTPException(400, "feishu.duplicate_schedule_in_request")
        # Check under the row locks. Otherwise a second submission, a linked approval or
        # a manual payment committed after the checks would pay the instalment twice.
        await db.execute(
            select(PaymentSchedule.id)
            .where(PaymentSchedule.id.in_(schedule_ids))
            .order_by(PaymentSchedule.id)
            .with_for_update()
        )

        active_conflict = (
            (
                await db.execute(
                    select(FeishuPaymentApprovalItem.payment_schedule_id)
                    .join(FeishuPaymentApproval)
                    .where(
                        FeishuPaymentApprovalItem.payment_schedule_id.in_(schedule_ids),
                        FeishuPaymentApproval.business_stage.in_(list(ACTIVE_STAGES)),
                    )
                )
            )
            .scalars()
            .first()
        )
        if active_conflict is not None:
            raise HTTPException(409, "feishu.schedule_already_in_approval")

        # Also block if a non-cancelled PaymentRecord already exists for any target schedule.
        existing_pay = (
            (
                await db.execute(
                    select(PaymentRecord.payment_number).where(
                        PaymentRecord.schedule_item_id.in_(schedule_ids),
                        PaymentRecord.status != PaymentStatus.CANCELLED.value,
                    )
                )
            )
            .scalars()
            .first()
        )
        if existing_pay is not None:
            raise HTTPException(409, "feishu.schedule_already_has_payment")

        resolved_rows: list[dict[str, Any]] = []
        bill_tracking_numbers: set[str] = set()
        for item in items:
            sid = UUID(str(item["schedule_id"]))
            schedule, contract, po, _supplier, _company_name = await _load_schedule_context(db, sid)
            await db.refresh(schedule, with_for_update=True)
            if schedule.status == ScheduleItemStatus.PAID.value:
                raise HTTPException(409, "schedule_item.already_paid")
            if schedule.bill_number and schedule.bill_number.strip():
                bill_tracking_numbers.add(schedule.bill_number.strip())
            if item.get("contract_number") and str(item["contract_number"]).strip():
                cno = str(item["contract_number"]).strip()
                # Only treat per-period bill numbers (not parent framework contract_number) as unique keys.
                if not contract or cno != contract.contract_number:
                    bill_tracking_numbers.add(cno)

            contract_doc_ids = [UUID(str(d)) for d in (item.get("contract_document_ids") or [])]
            if not contract_doc_ids:
                raise HTTPException(400, "feishu.contract_attachment_required")

            has_invoice = bool(item.get("has_invoice", False))
            invoice_doc_ids = [UUID(str(d)) for d in (item.get("invoice_document_ids") or [])]
            if has_invoice and not invoice_doc_ids:
                raise HTTPException(400, "feishu.invoice_attachment_required")

            # Optionally persist newly uploaded contract docs back onto the Contract.
            if contract is not None and item.get("sync_attachments_to_contract", True):
                existing_cdoc_ids = set(
                    (
                        await db.execute(
                            select(ContractDocument.document_id).where(
                                ContractDocument.contract_id == contract.id
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                for did in contract_doc_ids:
                    if did not in existing_cdoc_ids:
                        db.add(
                            ContractDocument(
                                contract_id=contract.id,
                                document_id=did,
                                role="scan",
                            )
                        )

            # 1) Payment application form (.xlsx): auto-generate or use uploaded doc.
            if item.get("auto_generate_payment_form", True):
                xlsx_bytes, xlsx_filename = await generate_payment_document(
                    db, "finance_payment_form", schedule.id, actor=actor
                )
                uploaded_form = await feishu.upload_approval_file(
                    filename=xlsx_filename,
                    content=xlsx_bytes,
                    file_type="attachment",
                    content_type=(
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    ),
                )
                form_file_codes = [str(uploaded_form["code"])]
            else:
                pf_doc_id = item.get("payment_form_document_id")
                if not pf_doc_id:
                    raise HTTPException(400, "feishu.payment_form_attachment_required")
                form_file_codes = [
                    await _upload_mica_document_to_feishu(db, feishu, UUID(str(pf_doc_id)))
                ]

            # 2) Contract attachments.
            contract_file_codes = [
                await _upload_mica_document_to_feishu(db, feishu, did) for did in contract_doc_ids
            ]

            # 3) Invoice attachments (conditional).
            invoice_file_codes = (
                [await _upload_mica_document_to_feishu(db, feishu, did) for did in invoice_doc_ids]
                if has_invoice
                else []
            )

            # 4) Other attachments (optional).
            other_doc_ids = [UUID(str(d)) for d in (item.get("other_document_ids") or [])]
            other_file_codes = [
                await _upload_mica_document_to_feishu(db, feishu, did) for did in other_doc_ids
            ]

            from app.services import recurring_spend as rec_svc

            req_amt = Decimal(str(item["amount"]))
            rec_svc.assert_schedule_payable(schedule, contract, requested_amount=req_amt)

            resolved_rows.append(
                {
                    "schedule": schedule,
                    "contract": contract,
                    "po": po,
                    "supplier_id": (contract.supplier_id if contract else None)
                    or (po.supplier_id if po else None),
                    "is_foreign": bool(item.get("is_foreign", False)),
                    "project_name": str(item["project_name"]).strip(),
                    "fee_attribution": str(item.get("fee_attribution") or "non_rd"),
                    "contract_entity": str(item["contract_entity"]).strip(),
                    "contract_number": str(
                        item.get("contract_number")
                        or schedule.bill_number
                        or (contract.contract_number if contract else "")
                    ).strip(),
                    "amount": req_amt,
                    "currency": str(item.get("currency") or "CNY").upper(),
                    "payee_name": str(item.get("payee_name") or "").strip(),
                    "payee_bank": str(item.get("payee_bank") or "").strip(),
                    "payee_bank_account": str(item.get("payee_bank_account") or "").strip(),
                    "swift": str(item.get("swift") or "").strip(),
                    "routing_number": str(item.get("routing_number") or "").strip(),
                    "address": str(item.get("address") or "").strip(),
                    "notes": str(item.get("notes") or "").strip(),
                    "has_invoice": has_invoice,
                    "invoice_id": UUID(str(item["invoice_id"])) if item.get("invoice_id") else None,
                    "invoice_document_ids": invoice_doc_ids,
                    "payment_form_file_codes": form_file_codes,
                    "contract_file_codes": contract_file_codes,
                    "invoice_file_codes": invoice_file_codes,
                    "other_file_codes": other_file_codes,
                }
            )

        final_reason = _format_mica_initiated_reason(reason, actor)
        form_payload = build_feishu_form_payload(
            parsed_def,
            reason=final_reason,
            payment_deadline=payment_deadline,
            rows=resolved_rows,
        )

        # Pre-allocate all payment numbers BEFORE creating the remote Feishu instance so any
        # DB/length/constraint problem surfaces cleanly without leaving an orphan remote approval.
        allocated_payment_numbers: list[str] = []
        seen_alloc_counts: dict[str, int] = {}
        for row in resolved_rows:
            contract = row["contract"]
            po = row["po"]
            prefix_label = contract.contract_number if contract else (po.po_number if po else "PAY")
            base_num = await _allocate_payment_number(db, prefix_label)
            offset = seen_alloc_counts.get(prefix_label, 0)
            if offset > 0:
                stem, seq_str = base_num.rsplit("-", 1)
                base_num = f"{stem}-{int(seq_str) + offset:03d}"
            seen_alloc_counts[prefix_label] = offset + 1
            allocated_payment_numbers.append(base_num)

        idempotency_uuid = clean_idem or str(new_uuid())

        # Check remote Feishu for an existing PENDING orphan (matching bill_number or uuid)
        # before creating a duplicate remote instance.
        orphan = await _find_orphan_remote_approval_for_rows(
            feishu,
            parsed_def.approval_code,
            tracking_numbers=bill_tracking_numbers,
            idempotency_uuid=idempotency_uuid,
        )
        if orphan is not None and orphan.get("instance_code"):
            orphan_code = str(orphan["instance_code"])
            orphan_serial = str(orphan.get("serial_number") or orphan_code)
            existing_tracked = (
                await db.execute(
                    select(FeishuPaymentApproval).where(
                        FeishuPaymentApproval.instance_code == orphan_code
                    )
                )
            ).scalar_one_or_none()
            if existing_tracked is not None:
                return await get_feishu_approval_by_id(db, existing_tracked.id)
            raise HTTPException(
                409,
                f"feishu.remote_duplicate_pending:{orphan_serial} ({orphan_code})",
            )

        create_resp = await feishu.create_approval_instance(
            parsed_def.approval_code,
            form_values=form_payload,
            user_id=actor.feishu_user_id or None,
            open_id=actor.feishu_open_id if not actor.feishu_user_id else None,
            node_approver_open_id_list=node_approver_open_id_list,
            uuid=idempotency_uuid,
            allow_resubmit=True,
        )
        instance_code = str((create_resp.get("data") or {}).get("instance_code") or "")
        if not instance_code:
            raise FeishuError("feishu.create_missing_instance_code")

        grace_days = await system_params.get_int_or(db, "payment.invoice_grace_days", 30)

        approval = FeishuPaymentApproval(
            id=new_uuid(),
            instance_code=instance_code,
            approval_code=parsed_def.approval_code,
            idempotency_uuid=idempotency_uuid,
            initiator_id=actor.id,
            initiator_feishu_user_id=actor.feishu_user_id or actor.feishu_open_id,
            reason=final_reason,
            payment_deadline=payment_deadline,
            feishu_status="PENDING",
            business_stage=FeishuPaymentStage.IN_REVIEW.value,
            current_node_name=parsed_def.selectable_nodes[0]["name"]
            if parsed_def.selectable_nodes
            else None,
            source="mica",
            approvers_json=node_approvers,
        )
        db.add(approval)
        await db.flush()

        created_links: list[tuple[PaymentRecord, FeishuPaymentApprovalItem, dict[str, Any]]] = []
        for row_idx, (row, payment_number) in enumerate(
            zip(resolved_rows, allocated_payment_numbers, strict=True)
        ):
            schedule = row["schedule"]
            contract = row["contract"]
            po = row["po"]
            timing = "prepaid" if row["has_invoice"] else "postpaid"

            payment = PaymentRecord(
                id=new_uuid(),
                payment_number=payment_number,
                po_id=po.id if po is not None else None,
                contract_id=contract.id if contract else None,
                installment_no=schedule.installment_no,
                amount=row["amount"],
                currency=row["currency"],
                due_date=payment_deadline,
                payment_date=None,
                payment_method="bank_transfer",
                transaction_ref=instance_code,
                status=PaymentStatus.PENDING.value,
                notes=row["notes"] or None,
                invoice_timing=timing,
                invoice_due_date=(
                    date.today() + timedelta(days=grace_days) if timing == "postpaid" else None
                ),
                invoice_id=row["invoice_id"],
                schedule_item_id=schedule.id,
            )
            db.add(payment)
            await db.flush()

            appr_item = FeishuPaymentApprovalItem(
                id=new_uuid(),
                approval_id=approval.id,
                row_index=row_idx,
                payment_schedule_id=schedule.id,
                payment_record_id=payment.id,
                contract_id=contract.id if contract else None,
                po_id=po.id if po is not None else None,
                invoice_id=row["invoice_id"],
                project_name=row["project_name"],
                amount=row["amount"],
                currency=row["currency"],
                is_foreign=row["is_foreign"],
                fee_attribution=row["fee_attribution"],
                contract_entity=row["contract_entity"],
                has_invoice=row["has_invoice"],
            )
            db.add(appr_item)
            created_links.append((payment, appr_item, row))

        await db.commit()

        # Best-effort auto-ingest newly uploaded invoice files into Mica's Invoice ledger
        # and link them back to the PaymentRecord + FeishuPaymentApprovalItem.
        for payment, appr_item, row in created_links:
            if (
                row["has_invoice"]
                and row["invoice_id"] is None
                and row["invoice_document_ids"]
                and row.get("supplier_id")
            ):
                try:
                    inv = await _auto_ingest_invoice_documents(
                        db,
                        actor,
                        supplier_id=row["supplier_id"],
                        currency=row["currency"],
                        project_name=row["project_name"],
                        doc_ids=row["invoice_document_ids"],
                        po_id=row["po"].id if row["po"] is not None else None,
                        contract_id=row["contract"].id if row["contract"] is not None else None,
                        notes_hint=f"Auto-ingested from Feishu payment approval {instance_code}",
                    )
                    if inv is not None:
                        pay_obj = await db.get(PaymentRecord, payment.id)
                        item_obj = await db.get(FeishuPaymentApprovalItem, appr_item.id)
                        if pay_obj is not None:
                            pay_obj.invoice_id = inv.id
                        if item_obj is not None:
                            item_obj.invoice_id = inv.id
                        await db.commit()
                except Exception:
                    await db.rollback()
                    logger.warning(
                        "feishu: auto invoice ingest failed for approval=%s row=%s",
                        instance_code,
                        appr_item.row_index,
                        exc_info=True,
                    )

        # Pull initial serial_number & timeline right away (best-effort).
        try:
            await sync_feishu_approval_instance(db, instance_code, client=feishu)
        except Exception:
            logger.warning("feishu: initial sync after create failed for %s", instance_code)

        return await get_feishu_approval_by_id(db, approval.id)
    except FeishuError as err:
        await db.rollback()
        if err.code == 99991672:
            raise HTTPException(
                403,
                f"feishu.permission_denied: {err}",
            ) from err
        raise HTTPException(502, f"feishu.submit_failed: {err}") from err
    finally:
        await feishu.close()


def _ms_to_utc(ms: Any) -> datetime | None:
    if not ms:
        return None
    try:
        val = int(ms)
        if val <= 0:
            return None
        return datetime.fromtimestamp(val / 1000, tz=UTC)
    except (TypeError, ValueError):
        return None


def _is_pay_node(task: dict[str, Any]) -> bool:
    node_id = str(task.get("node_id") or "")
    node_name = str(task.get("node_name") or "")
    return node_id in PAY_NODE_IDS or "办理付款" in node_name


def _derive_stage_from_instance(
    inst: dict[str, Any],
) -> tuple[str, str | None, bool, datetime | None, datetime | None]:
    """Derive (business_stage, current_node_name, is_paid, paid_at, completed_at)."""
    feishu_status = str(inst.get("status") or "PENDING")
    tasks = sorted(
        inst.get("task_list") or [],
        key=lambda t: int(t.get("start_time") or 0),
    )

    paid_task = next(
        (t for t in tasks if _is_pay_node(t) and t.get("status") == "APPROVED"),
        None,
    )
    is_paid = paid_task is not None
    paid_at = _ms_to_utc(paid_task.get("end_time")) if paid_task else None
    completed_at = _ms_to_utc(inst.get("end_time")) if feishu_status == "APPROVED" else None

    if feishu_status == "REJECTED":
        return (
            FeishuPaymentStage.REJECTED.value,
            None,
            is_paid,
            paid_at,
            _ms_to_utc(inst.get("end_time")),
        )
    if feishu_status in ("CANCELED", "DELETED"):
        return (
            FeishuPaymentStage.CANCELED.value,
            None,
            is_paid,
            paid_at,
            _ms_to_utc(inst.get("end_time")),
        )

    pending_tasks = [t for t in tasks if t.get("status") == "PENDING"]
    current_node = str(pending_tasks[-1].get("node_name") or "") if pending_tasks else None

    if feishu_status == "APPROVED":
        return FeishuPaymentStage.COMPLETED.value, None, True, paid_at or completed_at, completed_at

    if is_paid:
        return (
            FeishuPaymentStage.PAID_PENDING_INVOICE.value,
            current_node or "补交发票",
            True,
            paid_at,
            None,
        )

    if current_node:
        if "纸质" in current_node:
            return FeishuPaymentStage.WAITING_PAPER.value, current_node, False, None, None
        if "财务" in current_node:
            return FeishuPaymentStage.FINANCE_REVIEW.value, current_node, False, None, None
        if "办理付款" in current_node or "Handle" in current_node:
            return FeishuPaymentStage.PAYING.value, current_node, False, None, None

    return FeishuPaymentStage.IN_REVIEW.value, current_node, False, None, None


async def _archive_timeline_files(
    db: AsyncSession,
    feishu: ApprovalClient,
    *,
    timeline: list[dict[str, Any]],
    node_keys: frozenset[str],
    existing_doc_ids: list[str],
    doc_category: str,
    uploaded_by_id: UUID | None,
) -> list[str]:
    """Download newly attached files on target timeline nodes into local Document storage."""
    doc_ids = list(existing_doc_ids)
    known_ids = set(doc_ids)

    for entry in timeline:
        nk = str(entry.get("node_key") or "")
        if nk not in node_keys:
            continue
        for fobj in entry.get("files") or []:
            if not isinstance(fobj, dict) or not fobj.get("url"):
                continue
            url = str(fobj["url"])
            title = str(fobj.get("title") or "feishu_attachment")
            try:
                content, content_type = await feishu.download_file(url)
                if not content:
                    continue
                if content_type == "application/octet-stream":
                    guessed, _ = mimetypes.guess_type(title)
                    if guessed:
                        content_type = guessed
                doc = await doc_svc.store_document_bytes(
                    db,
                    content=content,
                    filename=title,
                    content_type=content_type,
                    doc_category=doc_category,
                    uploaded_by_id=uploaded_by_id,
                )
                doc_id_str = str(doc.id)
                if doc_id_str not in known_ids:
                    known_ids.add(doc_id_str)
                    doc_ids.append(doc_id_str)
            except Exception as exc:
                logger.warning("feishu: failed to archive timeline file %s: %s", title, exc)
    return doc_ids


def _build_timeline_snapshot(
    inst: dict[str, Any],
    user_labels: dict[str, str],
) -> list[dict[str, Any]]:
    task_node_by_key: dict[str, str] = {}
    for tk in inst.get("task_list") or []:
        if tk.get("node_id") and tk.get("node_name"):
            task_node_by_key[str(tk["node_id"])] = str(tk["node_name"])

    snapshot: list[dict[str, Any]] = []
    for tl in inst.get("timeline") or []:
        oid = str(tl.get("open_id") or "")
        uid = str(tl.get("user_id") or "")
        actor_name = user_labels.get(oid) or user_labels.get(uid) or oid[:12] or uid
        ts = _ms_to_utc(tl.get("create_time"))
        files = [
            {"title": str(f.get("title") or ""), "type": str(f.get("type") or "")}
            for f in (tl.get("files") or [])
            if isinstance(f, dict)
        ]
        snapshot.append(
            {
                "type": str(tl.get("type") or ""),
                "time": ts.isoformat() if ts else None,
                "user": actor_name,
                "node_key": str(tl.get("node_key") or ""),
                "comment": str(tl.get("comment") or ""),
                "files": files,
            }
        )
    return snapshot


async def sync_feishu_approval_instance(
    db: AsyncSession,
    instance_code: str,
    *,
    client: ApprovalClient | None = None,
) -> FeishuPaymentApproval | None:
    approval = (
        await db.execute(
            select(FeishuPaymentApproval)
            .where(FeishuPaymentApproval.instance_code == instance_code)
            .options(selectinload(FeishuPaymentApproval.items))
        )
    ).scalar_one_or_none()
    if approval is None:
        return None

    owns_client = client is None
    feishu = client or await _make_approval_client(db)
    try:
        resp = await feishu.get_approval_instance(instance_code)
        inst = resp.get("data") or {}
        if not inst:
            return approval

        prev_paid = approval.paid_at is not None
        prev_stage = approval.business_stage

        stage, current_node, is_paid, paid_at, completed_at = _derive_stage_from_instance(inst)
        approval.feishu_status = str(inst.get("status") or approval.feishu_status)
        if inst.get("serial_number"):
            approval.serial_number = str(inst["serial_number"])
        approval.business_stage = stage
        approval.current_node_name = current_node
        if paid_at:
            approval.paid_at = paid_at
        if completed_at:
            approval.completed_at = completed_at
        approval.last_synced_at = datetime.now(UTC)
        approval.sync_error = None

        # Archive bank payment receipts & supplemental invoices from timeline.
        timeline = list(inst.get("timeline") or [])
        if is_paid:
            approval.receipt_document_ids = await _archive_timeline_files(
                db,
                feishu,
                timeline=timeline,
                node_keys=PAY_TIMELINE_NODE_KEYS,
                existing_doc_ids=list(approval.receipt_document_ids or []),
                doc_category="payment_receipt",
                uploaded_by_id=approval.initiator_id,
            )
            approval.supplement_invoice_document_ids = await _archive_timeline_files(
                db,
                feishu,
                timeline=timeline,
                node_keys=SUPPLEMENT_INVOICE_TIMELINE_NODE_KEYS,
                existing_doc_ids=list(approval.supplement_invoice_document_ids or []),
                doc_category="invoice",
                uploaded_by_id=approval.initiator_id,
            )

        # Resolve timeline user names from Mica users + fallback labels.
        users = (await db.execute(select(User))).scalars().all()
        user_labels: dict[str, str] = {}
        for u in users:
            if u.feishu_open_id:
                user_labels[u.feishu_open_id] = u.display_name
            if u.feishu_user_id:
                user_labels[u.feishu_user_id] = u.display_name
        fallback_raw = await system_params.get(db, "feishu.payment_approver_labels", {})
        if isinstance(fallback_raw, dict):
            for k, v in fallback_raw.items():
                user_labels.setdefault(str(k), str(v))
        approval.timeline_snapshot = _build_timeline_snapshot(inst, user_labels)

        # Business state propagation (idempotent!).
        ref_value = approval.serial_number or approval.instance_code
        newly_confirmed_count = 0

        if is_paid:
            paid_date = (paid_at or datetime.now(UTC)).date()
            for item in approval.items:
                payment = (
                    await db.get(PaymentRecord, item.payment_record_id)
                    if item.payment_record_id
                    else None
                )
                if payment is not None:
                    await db.refresh(payment, with_for_update=True)
                    if payment.status != PaymentStatus.CONFIRMED.value:
                        payment.status = PaymentStatus.CONFIRMED.value
                        payment.payment_date = paid_date
                        payment.transaction_ref = ref_value
                        newly_confirmed_count += 1

                        if payment.po_id:
                            po = (
                                await db.execute(
                                    select(PurchaseOrder)
                                    .where(PurchaseOrder.id == payment.po_id)
                                    .with_for_update()
                                )
                            ).scalar_one_or_none()
                            if po is not None:
                                po.amount_paid = (po.amount_paid or Decimal("0")) + payment.amount
                    elif (
                        approval.serial_number and payment.transaction_ref == approval.instance_code
                    ):
                        payment.transaction_ref = approval.serial_number

                if item.payment_schedule_id:
                    schedule = await db.get(PaymentSchedule, item.payment_schedule_id)
                    if schedule is not None and schedule.status != ScheduleItemStatus.PAID.value:
                        schedule.status = ScheduleItemStatus.PAID.value
                        schedule.actual_amount = payment.amount if payment else item.amount
                        schedule.actual_date = paid_date
                        if payment is not None:
                            schedule.payment_record_id = payment.id

        elif stage in (FeishuPaymentStage.REJECTED.value, FeishuPaymentStage.CANCELED.value):
            for item in approval.items:
                if item.payment_record_id:
                    payment = await db.get(PaymentRecord, item.payment_record_id)
                    if payment is not None and payment.status == PaymentStatus.PENDING.value:
                        payment.status = PaymentStatus.CANCELLED.value
                        payment.transaction_ref = ref_value

        # Send non-blocking notifications on meaningful state transitions.
        if approval.initiator_id:
            try:
                if is_paid and not prev_paid:
                    title = (
                        f"飞书付款已打款（{ref_value}）"
                        if stage == FeishuPaymentStage.COMPLETED.value
                        else f"飞书付款已打款，请按期补交发票（{ref_value}）"
                    )
                    await create_notification(
                        db,
                        user_id=approval.initiator_id,
                        title=title,
                        body=approval.reason or ref_value,
                        category=NotificationCategory.PAYMENT_PENDING,
                        resource_type="feishu_payment_approval",
                        resource_id=approval.id,
                        dedupe_key=f"feishu_pay_paid:{approval.instance_code}",
                    )
                elif stage != prev_stage and stage in (
                    FeishuPaymentStage.REJECTED.value,
                    FeishuPaymentStage.CANCELED.value,
                ):
                    verb = "已拒绝" if stage == FeishuPaymentStage.REJECTED.value else "已撤回"
                    await create_notification(
                        db,
                        user_id=approval.initiator_id,
                        title=f"飞书付款审批{verb}（{ref_value}）",
                        body=approval.reason or ref_value,
                        category=NotificationCategory.PAYMENT_PENDING,
                        resource_type="feishu_payment_approval",
                        resource_id=approval.id,
                        dedupe_key=f"feishu_pay_closed:{approval.instance_code}:{stage}",
                    )
            except Exception:
                logger.warning("feishu: payment sync notification failed for %s", instance_code)

        await db.commit()
        logger.info(
            "feishu: synced payment approval %s stage=%s confirmed=%d receipts=%d",
            ref_value,
            stage,
            newly_confirmed_count,
            len(approval.receipt_document_ids or []),
        )
        return await get_feishu_approval_by_id(db, approval.id)
    except Exception as exc:
        approval.sync_error = str(exc)[:500]
        approval.last_synced_at = datetime.now(UTC)
        await db.commit()
        raise
    finally:
        if owns_client:
            await feishu.close()


async def sync_pending_feishu_approvals(db: AsyncSession) -> dict[str, int]:
    enabled, workflow_enabled, _code = await _require_feishu_payment_config(db)
    if not enabled or not workflow_enabled:
        return {"checked": 0, "synced": 0, "failed": 0}

    pending_codes = (
        (
            await db.execute(
                select(FeishuPaymentApproval.instance_code).where(
                    FeishuPaymentApproval.business_stage.in_(list(ACTIVE_STAGES))
                )
            )
        )
        .scalars()
        .all()
    )
    if not pending_codes:
        return {"checked": 0, "synced": 0, "failed": 0}

    synced = 0
    failed = 0
    feishu = await _make_approval_client(db)
    try:
        for code in pending_codes:
            try:
                await sync_feishu_approval_instance(db, code, client=feishu)
                synced += 1
            except Exception as exc:
                failed += 1
                logger.warning("feishu: scheduled sync failed for %s: %s", code, exc)
    finally:
        await feishu.close()

    return {"checked": len(pending_codes), "synced": synced, "failed": failed}


async def list_unlinked_remote_approvals(
    db: AsyncSession,
    actor: User,
    *,
    days: int = 90,
    only_mine: bool = True,
    limit: int = 40,
) -> list[dict[str, Any]]:
    enabled, workflow_enabled, approval_code = await _require_feishu_payment_config(db)
    if not enabled or not workflow_enabled or not approval_code:
        raise HTTPException(400, "feishu.payment_workflow_disabled")

    already_linked = set(
        (await db.execute(select(FeishuPaymentApproval.instance_code))).scalars().all()
    )

    now_ms = int(time.time() * 1000)
    start_ms = now_ms - max(1, min(days, 365)) * 24 * 3600 * 1000

    feishu = await _make_approval_client(db)
    try:
        codes: list[str] = []
        page_token: str | None = None
        for _ in range(10):
            resp = await feishu.list_approval_instances(
                approval_code,
                start_time_ms=start_ms,
                end_time_ms=now_ms,
                page_size=100,
                page_token=page_token,
            )
            data = resp.get("data") or {}
            codes.extend(data.get("instance_code_list") or [])
            if not data.get("has_more"):
                break
            page_token = data.get("page_token")

        unlinked = [c for c in reversed(codes) if c not in already_linked][:limit]

        sem = asyncio.Semaphore(5)

        async def _fetch_summary(code: str) -> dict[str, Any] | None:
            async with sem:
                try:
                    resp = await feishu.get_approval_instance(code)
                    inst = resp.get("data") or {}
                except FeishuError:
                    return None
                if not inst:
                    return None
                if only_mine and (actor.feishu_user_id or actor.feishu_open_id):
                    uid_match = actor.feishu_user_id and inst.get("user_id") == actor.feishu_user_id
                    oid_match = actor.feishu_open_id and inst.get("open_id") == actor.feishu_open_id
                    if not (uid_match or oid_match):
                        return None

                form = json.loads(inst.get("form") or "[]")
                reason = ""
                deadline = None
                rows: list[dict[str, Any]] = []
                for w in form:
                    if w.get("id") == WIDGET_REASON:
                        reason = str(w.get("value") or "")
                    elif w.get("id") == WIDGET_DEADLINE:
                        deadline = str(w.get("value") or "")[:10] or None
                    elif w.get("id") == WIDGET_DETAILS:
                        for row in w.get("value") or []:
                            rmap = {f.get("id"): f for f in row if isinstance(f, dict)}
                            amt_obj = rmap.get(WIDGET_AMOUNT) or {}
                            ext = amt_obj.get("ext")
                            currency = (
                                str(ext.get("currency") or "CNY")
                                if isinstance(ext, dict)
                                else "CNY"
                            )
                            rows.append(
                                {
                                    "project_name": str(
                                        (rmap.get(WIDGET_PROJECT) or {}).get("value") or ""
                                    ),
                                    "contract_number": str(
                                        (rmap.get(WIDGET_CONTRACT_NO) or {}).get("value") or ""
                                    ),
                                    "contract_entity": str(
                                        (rmap.get(WIDGET_ENTITY) or {}).get("value") or ""
                                    ),
                                    "amount": str(amt_obj.get("value") or "0"),
                                    "currency": currency,
                                    "has_invoice": str(
                                        (rmap.get(WIDGET_HAS_INVOICE) or {}).get("value") or ""
                                    )
                                    == "包含",
                                }
                            )

                stage, current_node, _is_paid, paid_at, _completed_at = _derive_stage_from_instance(
                    inst
                )
                start_dt = _ms_to_utc(inst.get("start_time"))
                return {
                    "instance_code": code,
                    "serial_number": inst.get("serial_number"),
                    "feishu_status": inst.get("status"),
                    "business_stage": stage,
                    "current_node_name": current_node,
                    "reason": reason,
                    "payment_deadline": deadline,
                    "started_at": start_dt.isoformat() if start_dt else None,
                    "paid_at": paid_at.isoformat() if paid_at else None,
                    "rows": rows,
                }

        results = await asyncio.gather(*(_fetch_summary(c) for c in unlinked))
        return [r for r in results if r is not None]
    except FeishuError as err:
        raise HTTPException(502, f"feishu.list_failed: {err}") from err
    finally:
        await feishu.close()


@dataclass
class _LinkLine:
    """One instalment and the approval row that pays it, if that can be told."""

    schedule: PaymentSchedule
    contract: Contract | None
    po: PurchaseOrder | None
    supplier: Supplier | None
    company_name: str
    currency: str
    expected: Decimal
    row: dict[str, Any] = field(default_factory=dict)
    amount: Decimal = Decimal("0")


def _parse_link_form(
    inst: dict[str, Any],
) -> tuple[str, date | None, list[dict[str, Any]]]:
    """Read reason, deadline and payment rows of a remote approval. Never guesses an amount."""
    reason = ""
    deadline: date | None = None
    rows: list[dict[str, Any]] = []
    for w in json.loads(inst.get("form") or "[]"):
        if w.get("id") == WIDGET_REASON:
            reason = str(w.get("value") or "")
        elif w.get("id") == WIDGET_DEADLINE:
            deadline = _parse_iso_date(w.get("value"))
        elif w.get("id") == WIDGET_DETAILS:
            for row in w.get("value") or []:
                rmap = {f.get("id"): f for f in row if isinstance(f, dict)}

                def text(widget_id: str, fields: dict[Any, Any] = rmap) -> str:
                    return str((fields.get(widget_id) or {}).get("value") or "").strip()

                amount = _parse_positive_decimal(text(WIDGET_AMOUNT))
                if amount is None:
                    raise HTTPException(422, "feishu.link_amount_unreadable")
                ext = (rmap.get(WIDGET_AMOUNT) or {}).get("ext")
                currency = str(ext.get("currency") or "CNY") if isinstance(ext, dict) else "CNY"
                rows.append(
                    {
                        "project_name": text(WIDGET_PROJECT),
                        "contract_entity": text(WIDGET_ENTITY),
                        "payee_name": text(WIDGET_PAYEE),
                        "is_foreign": text(WIDGET_DOMESTIC) == "国外采购",
                        "fee_attribution": "rd" if text(WIDGET_FEE_ATTR) == "研发" else "non_rd",
                        "has_invoice": text(WIDGET_HAS_INVOICE) == "包含",
                        "amount": amount,
                        "currency": currency.upper(),
                    }
                )
    if not rows:
        raise HTTPException(422, "feishu.link_amount_unreadable")
    return reason, deadline, rows


def _pair_rows_with_schedules(lines: list[_LinkLine], rows: list[dict[str, Any]]) -> None:
    """Decide which row pays which instalment, and what to record for it.

    The order of the selection says nothing about the order of the rows, so equal
    amounts are paired first. A single row and a single instalment left over belong
    together and the approved amount is what finance pays. Anything else stays
    ambiguous: then the amount of the instalment is recorded.
    """
    open_rows = list(rows)
    open_lines: list[_LinkLine] = []
    for line in lines:
        line.amount = line.expected
        match = next(
            (
                r
                for r in open_rows
                if r["currency"] == line.currency and r["amount"] == line.expected
            ),
            None,
        )
        if match is None:
            open_lines.append(line)
        else:
            line.row = match
            open_rows.remove(match)
    decisive = len(open_lines) == len(open_rows) == 1
    for line in open_lines:
        rest = next((r for r in open_rows if r["currency"] == line.currency), None)
        if rest is not None:
            line.row = rest
            open_rows.remove(rest)
            # A payment that is already recorded keeps its amount.
            if decisive and line.schedule.payment_record_id is None:
                line.amount = rest["amount"]


def _totals_by_currency(pairs: list[tuple[str, Decimal]]) -> dict[str, Decimal]:
    totals: dict[str, Decimal] = {}
    for currency, amount in pairs:
        totals[currency] = totals.get(currency, Decimal("0")) + amount
    return totals


def _payee_key(name: str | None) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", name or "")).casefold()


async def _assert_linkable(
    db: AsyncSession, *, schedule_ids: list[UUID], instance_code: str, serial_number: str | None
) -> None:
    """Refuse an approval that is in use, and instalments that are being or have been paid."""
    same_instance = FeishuPaymentApproval.instance_code == instance_code
    if serial_number:
        # Another spelling of the code must not get past the check.
        same_instance = or_(same_instance, FeishuPaymentApproval.serial_number == serial_number)
    if (
        await db.execute(select(FeishuPaymentApproval.id).where(same_instance).limit(1))
    ).scalar_one_or_none() is not None:
        raise HTTPException(409, "feishu.instance_already_linked")

    earlier = (
        await db.execute(
            select(FeishuPaymentApproval.business_stage)
            .join(FeishuPaymentApprovalItem)
            .where(
                FeishuPaymentApprovalItem.payment_schedule_id.in_(schedule_ids),
                or_(
                    FeishuPaymentApproval.business_stage.in_(list(ACTIVE_STAGES)),
                    and_(
                        FeishuPaymentApproval.business_stage == FeishuPaymentStage.COMPLETED.value,
                        # Gone once the payment was deleted; then it may be linked anew.
                        FeishuPaymentApprovalItem.payment_record_id.is_not(None),
                    ),
                ),
            )
        )
    ).scalars()
    stages = set(earlier)
    if stages & ACTIVE_STAGES:
        raise HTTPException(409, "feishu.schedule_already_in_approval")
    if stages:
        raise HTTPException(409, "feishu.schedule_already_paid_by_approval")

    # The payment an instalment points to is reused below. Any other open one would be
    # confirmed a second time.
    other_payment = (
        await db.execute(
            select(PaymentRecord.id)
            .join(PaymentSchedule, PaymentSchedule.id == PaymentRecord.schedule_item_id)
            .where(
                PaymentSchedule.id.in_(schedule_ids),
                PaymentRecord.status != PaymentStatus.CANCELLED.value,
                PaymentSchedule.payment_record_id.is_distinct_from(PaymentRecord.id),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if other_payment is not None:
        raise HTTPException(409, "feishu.schedule_already_has_payment")


async def _compare_link(
    db: AsyncSession, inst: dict[str, Any], schedule_ids: list[UUID], rows: list[dict[str, Any]]
) -> tuple[list[_LinkLine], dict[str, Any]]:
    """Pair an approval with instalments and list what differs.

    Raises for what is certainly wrong. An amount or payee that differs can be legitimate
    (part payment, tax, an approval that also pays something else), so it is reported for
    the user to confirm.
    """
    from app.services import recurring_spend as rec_svc

    lines: list[_LinkLine] = []
    for sid in schedule_ids:
        schedule, contract, po, supplier, company_name = await _load_schedule_context(db, sid)
        rec_svc.assert_schedule_payable(schedule, contract)
        currency = (
            (contract.currency if contract else None) or (po.currency if po else None) or "CNY"
        ).upper()
        if currency not in {r["currency"] for r in rows}:
            raise HTTPException(409, "feishu.link_currency_mismatch")
        expected = (
            schedule.actual_amount
            if schedule.actual_amount is not None
            else rec_svc.effective_schedule_amount(schedule)
        )
        lines.append(_LinkLine(schedule, contract, po, supplier, company_name, currency, expected))
    _pair_rows_with_schedules(lines, rows)

    approval_totals = _totals_by_currency([(r["currency"], r["amount"]) for r in rows])
    schedule_totals = _totals_by_currency([(ln.currency, ln.expected) for ln in lines])
    for line in lines:
        covered_exactly = (
            line.row.get("amount") == line.expected
            or approval_totals[line.currency] == schedule_totals[line.currency]
        )
        if not covered_exactly:
            rec_svc.assert_schedule_payable(
                line.schedule,
                line.contract,
                requested_amount=line.row.get("amount", approval_totals[line.currency]),
            )

    approval_payees = list(dict.fromkeys(r["payee_name"] for r in rows if r["payee_name"]))
    approved_keys = {_payee_key(name) for name in approval_payees}
    other_payees = list(
        dict.fromkeys(
            ln.supplier.payee_name or ln.supplier.name
            for ln in lines
            if ln.supplier
            and approved_keys.isdisjoint(
                {_payee_key(ln.supplier.payee_name), _payee_key(ln.supplier.name)}
            )
        )
    )
    amount_differs = approval_totals != schedule_totals
    payee_differs = bool(approval_payees and other_payees)

    def shown(totals: dict[str, Decimal]) -> dict[str, str]:
        return {currency: f"{amount.normalize():f}" for currency, amount in totals.items()}

    return lines, {
        "serial_number": str(inst["serial_number"]) if inst.get("serial_number") else None,
        "needs_confirmation": amount_differs or payee_differs,
        "amount_differs": amount_differs,
        "approval_totals": shown(approval_totals),
        "schedule_totals": shown(schedule_totals),
        "recorded_totals": shown(_totals_by_currency([(ln.currency, ln.amount) for ln in lines])),
        "payee_differs": payee_differs,
        "approval_payees": approval_payees,
        "schedule_payees": other_payees,
    }


async def _fetch_link_instance(feishu: ApprovalClient, instance_code: str) -> dict[str, Any]:
    try:
        inst = (await feishu.get_approval_instance(instance_code)).get("data") or {}
    except FeishuError as err:
        raise HTTPException(502, f"feishu.link_failed: {err}") from err
    if not inst:
        raise HTTPException(404, "feishu.instance_not_found")
    return inst


async def check_feishu_approval_link(
    db: AsyncSession, *, instance_code: str, schedule_ids: list[UUID]
) -> dict[str, Any]:
    """Compare an approval with instalments without linking anything."""
    clean_code = instance_code.strip()
    unique_ids = list(dict.fromkeys(schedule_ids))
    feishu = await _make_approval_client(db)
    try:
        inst = await _fetch_link_instance(feishu, clean_code)
    finally:
        await feishu.close()
    await _assert_linkable(
        db,
        schedule_ids=unique_ids,
        instance_code=clean_code,
        serial_number=inst.get("serial_number"),
    )
    _reason, _deadline, rows = _parse_link_form(inst)
    _lines, comparison = await _compare_link(db, inst, unique_ids, rows)
    return comparison


async def link_existing_feishu_approval(
    db: AsyncSession,
    actor: User,
    *,
    instance_code: str,
    schedule_ids: list[UUID],
    confirm_differences: bool = False,
) -> FeishuPaymentApproval:
    if not schedule_ids:
        raise HTTPException(400, "feishu.no_schedules_selected")

    clean_code = instance_code.strip()
    unique_ids = list(dict.fromkeys(schedule_ids))
    feishu = await _make_approval_client(db)
    try:
        inst = await _fetch_link_instance(feishu, clean_code)
        # Two people may link the same instalment at once: check under the row lock.
        await db.execute(
            select(PaymentSchedule)
            .where(PaymentSchedule.id.in_(unique_ids))
            .order_by(PaymentSchedule.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        await _assert_linkable(
            db,
            schedule_ids=unique_ids,
            instance_code=clean_code,
            serial_number=inst.get("serial_number"),
        )
        reason, deadline, rows = _parse_link_form(inst)
        lines, comparison = await _compare_link(db, inst, unique_ids, rows)
        if comparison["needs_confirmation"] and not confirm_differences:
            raise HTTPException(409, "feishu.link_confirmation_required")

        approval = FeishuPaymentApproval(
            id=new_uuid(),
            instance_code=clean_code,
            serial_number=comparison["serial_number"],
            approval_code=str(inst.get("approval_code") or ""),
            initiator_id=actor.id,
            initiator_feishu_user_id=str(inst.get("user_id") or inst.get("open_id") or ""),
            reason=reason,
            payment_deadline=deadline,
            feishu_status=str(inst.get("status") or "PENDING"),
            business_stage=FeishuPaymentStage.IN_REVIEW.value,
            source="linked",
        )
        db.add(approval)
        await db.flush()

        grace_days = await system_params.get_int_or(db, "payment.invoice_grace_days", 30)

        for idx, line in enumerate(lines):
            schedule, contract, po, rrow = line.schedule, line.contract, line.po, line.row

            # Reuse existing PaymentRecord if this schedule was already paid manually,
            # so sync will never double-count PO.amount_paid.
            payment_record_id = schedule.payment_record_id
            if payment_record_id is None:
                prefix_label = (
                    contract.contract_number if contract else (po.po_number if po else "PAY")
                )
                payment_number = await _allocate_payment_number(db, prefix_label)
                has_inv = bool(rrow.get("has_invoice", bool(schedule.invoice_id)))
                timing = "prepaid" if has_inv else "postpaid"
                payment = PaymentRecord(
                    id=new_uuid(),
                    payment_number=payment_number,
                    po_id=po.id if po is not None else None,
                    contract_id=contract.id if contract else None,
                    installment_no=schedule.installment_no,
                    amount=line.amount,
                    currency=line.currency,
                    due_date=deadline or schedule.planned_date,
                    payment_method="bank_transfer",
                    transaction_ref=approval.serial_number or clean_code,
                    status=PaymentStatus.PENDING.value,
                    invoice_timing=timing,
                    invoice_due_date=(
                        date.today() + timedelta(days=grace_days) if timing == "postpaid" else None
                    ),
                    invoice_id=schedule.invoice_id,
                    schedule_item_id=schedule.id,
                )
                db.add(payment)
                await db.flush()
                payment_record_id = payment.id

            db.add(
                FeishuPaymentApprovalItem(
                    id=new_uuid(),
                    approval_id=approval.id,
                    row_index=idx,
                    payment_schedule_id=schedule.id,
                    payment_record_id=payment_record_id,
                    contract_id=contract.id if contract else None,
                    po_id=po.id if po is not None else None,
                    invoice_id=schedule.invoice_id,
                    project_name=rrow.get("project_name")
                    or (contract.title if contract else (po.po_number if po else schedule.label)),
                    amount=line.amount,
                    currency=line.currency,
                    is_foreign=bool(rrow.get("is_foreign", False)),
                    fee_attribution=str(rrow.get("fee_attribution") or "non_rd"),
                    contract_entity=rrow.get("contract_entity") or line.company_name,
                    has_invoice=bool(rrow.get("has_invoice", False)),
                )
            )

        await db.commit()
        synced = await sync_feishu_approval_instance(db, clean_code, client=feishu)
        assert synced is not None
        return synced
    except FeishuError as err:
        await db.rollback()
        raise HTTPException(502, f"feishu.link_failed: {err}") from err
    finally:
        await feishu.close()


def _approval_eager_options() -> list[Any]:
    return [
        selectinload(FeishuPaymentApproval.initiator),
        selectinload(FeishuPaymentApproval.items).selectinload(FeishuPaymentApprovalItem.schedule),
        selectinload(FeishuPaymentApproval.items).selectinload(
            FeishuPaymentApprovalItem.payment_record
        ),
        selectinload(FeishuPaymentApproval.items)
        .selectinload(FeishuPaymentApprovalItem.contract)
        .selectinload(Contract.supplier),
        selectinload(FeishuPaymentApproval.items)
        .selectinload(FeishuPaymentApprovalItem.contract)
        .selectinload(Contract.company),
        selectinload(FeishuPaymentApproval.items)
        .selectinload(FeishuPaymentApprovalItem.po)
        .selectinload(PurchaseOrder.supplier),
        selectinload(FeishuPaymentApproval.items)
        .selectinload(FeishuPaymentApprovalItem.po)
        .selectinload(PurchaseOrder.company),
        selectinload(FeishuPaymentApproval.items)
        .selectinload(FeishuPaymentApprovalItem.po)
        .selectinload(PurchaseOrder.pr),
        selectinload(FeishuPaymentApproval.items)
        .selectinload(FeishuPaymentApprovalItem.po)
        .selectinload(PurchaseOrder.items),
    ]


def _entity_preview_fields(
    contract: Contract | None,
    po: PurchaseOrder | None,
) -> dict[str, Any]:
    supplier = (contract.supplier if contract else None) or (po.supplier if po else None)
    company = (contract.company if contract else None) or (po.company if po else None)
    pr = po.pr if po else None
    qty_ordered = sum((item.qty for item in (po.items or [])), Decimal("0")) if po else Decimal("0")
    return {
        "contract_id": str(contract.id) if contract else None,
        "contract_number": contract.contract_number if contract else None,
        "contract_title": contract.title if contract else None,
        "contract_status": contract.status if contract else None,
        "contract_total": str(contract.total_amount) if contract else None,
        "contract_signed_date": (
            contract.signed_date.isoformat() if contract and contract.signed_date else None
        ),
        "contract_expiry_date": (
            contract.expiry_date.isoformat() if contract and contract.expiry_date else None
        ),
        "po_id": str(po.id) if po else None,
        "po_number": po.po_number if po else None,
        "po_status": po.status if po else None,
        "po_total": str(po.total_amount) if po else None,
        "po_amount_paid": str(po.amount_paid) if po else None,
        "po_qty_received": str(po.qty_received) if po else None,
        "po_qty_ordered": str(qty_ordered) if po else None,
        "pr_id": str(pr.id) if pr else None,
        "pr_number": pr.pr_number if pr else None,
        "pr_title": (pr.title if pr else None) or (po.pr_title if po else None),
        "supplier_name": supplier.name if supplier else None,
        "company_name": (company.name_zh or company.name_en) if company else None,
    }


async def get_feishu_approval_by_id(db: AsyncSession, approval_id: UUID) -> FeishuPaymentApproval:
    approval = (
        await db.execute(
            select(FeishuPaymentApproval)
            .where(FeishuPaymentApproval.id == approval_id)
            .options(*_approval_eager_options())
        )
    ).scalar_one_or_none()
    if approval is None:
        raise HTTPException(404, "feishu.approval_not_found")
    return approval


async def list_feishu_approvals(
    db: AsyncSession,
    *,
    contract_id: UUID | None = None,
    po_id: UUID | None = None,
    schedule_id: UUID | None = None,
    business_stage: str | None = None,
    limit: int = 100,
    actor: User | None = None,
) -> list[FeishuPaymentApproval]:
    stmt = (
        select(FeishuPaymentApproval)
        .options(*_approval_eager_options())
        .order_by(FeishuPaymentApproval.created_at.desc())
        .limit(limit)
    )
    if business_stage:
        stmt = stmt.where(FeishuPaymentApproval.business_stage == business_stage)
    if contract_id or po_id or schedule_id:
        item_subq = select(FeishuPaymentApprovalItem.approval_id)
        if contract_id:
            item_subq = item_subq.where(FeishuPaymentApprovalItem.contract_id == contract_id)
        if po_id:
            item_subq = item_subq.where(FeishuPaymentApprovalItem.po_id == po_id)
        if schedule_id:
            item_subq = item_subq.where(
                FeishuPaymentApprovalItem.payment_schedule_id == schedule_id
            )
        stmt = stmt.where(FeishuPaymentApproval.id.in_(item_subq))

    if actor is not None:
        from sqlalchemy import or_

        from app.core.scoping import (
            has_full_access,
            visible_contract_id_subquery,
            visible_po_id_subquery,
        )

        if not has_full_access(actor):
            vis_c = await visible_contract_id_subquery(db, actor)
            vis_p = await visible_po_id_subquery(db, actor)
            vis_clauses = []
            if vis_c is not None:
                vis_clauses.append(FeishuPaymentApprovalItem.contract_id.in_(vis_c))
            if vis_p is not None:
                vis_clauses.append(FeishuPaymentApprovalItem.po_id.in_(vis_p))
            if vis_clauses:
                vis_appr_ids = select(FeishuPaymentApprovalItem.approval_id).where(
                    or_(*vis_clauses)
                )
                stmt = stmt.where(FeishuPaymentApproval.id.in_(vis_appr_ids))

    return list((await db.execute(stmt)).scalars().all())


async def serialize_feishu_approval(
    db: AsyncSession, approval: FeishuPaymentApproval
) -> dict[str, Any]:
    all_doc_ids: list[UUID] = []
    for raw_id in list(approval.receipt_document_ids or []) + list(
        approval.supplement_invoice_document_ids or []
    ):
        try:
            all_doc_ids.append(UUID(str(raw_id)))
        except ValueError:
            continue

    docs_by_id: dict[str, Document] = {}
    if all_doc_ids:
        docs = (
            (await db.execute(select(Document).where(Document.id.in_(all_doc_ids)))).scalars().all()
        )
        docs_by_id = {str(d.id): d for d in docs}

    def _serialize_docs(ids: list[str]) -> list[dict[str, Any]]:
        out = []
        for raw_id in ids:
            d = docs_by_id.get(str(raw_id))
            if d:
                out.append(
                    {
                        "document_id": str(d.id),
                        "filename": d.original_filename,
                        "content_type": d.content_type,
                        "file_size": d.file_size,
                    }
                )
        return out

    items_out = []
    total_by_currency: dict[str, Decimal] = {}
    for it in approval.items:
        total_by_currency[it.currency] = (
            total_by_currency.get(it.currency, Decimal("0")) + it.amount
        )
        preview = _entity_preview_fields(it.contract, it.po)
        items_out.append(
            {
                "id": str(it.id),
                "row_index": it.row_index,
                "payment_schedule_id": str(it.payment_schedule_id)
                if it.payment_schedule_id
                else None,
                "payment_record_id": str(it.payment_record_id) if it.payment_record_id else None,
                "payment_number": it.payment_record.payment_number if it.payment_record else None,
                "payment_status": it.payment_record.status if it.payment_record else None,
                "invoice_id": str(it.invoice_id) if it.invoice_id else None,
                "installment_no": it.schedule.installment_no if it.schedule else None,
                "schedule_label": it.schedule.label if it.schedule else None,
                "project_name": it.project_name,
                "amount": str(it.amount),
                "currency": it.currency,
                "is_foreign": it.is_foreign,
                "fee_attribution": it.fee_attribution,
                "contract_entity": it.contract_entity,
                "has_invoice": it.has_invoice,
                **preview,
            }
        )

    return {
        "id": str(approval.id),
        "instance_code": approval.instance_code,
        "serial_number": approval.serial_number,
        "approval_code": approval.approval_code,
        "initiator_id": str(approval.initiator_id) if approval.initiator_id else None,
        "initiator_name": approval.initiator.display_name if approval.initiator else None,
        "reason": approval.reason,
        "payment_deadline": approval.payment_deadline.isoformat()
        if approval.payment_deadline
        else None,
        "feishu_status": approval.feishu_status,
        "business_stage": approval.business_stage,
        "current_node_name": approval.current_node_name,
        "paid_at": approval.paid_at.isoformat() if approval.paid_at else None,
        "completed_at": approval.completed_at.isoformat() if approval.completed_at else None,
        "source": approval.source,
        "receipt_documents": _serialize_docs(list(approval.receipt_document_ids or [])),
        "supplement_invoice_documents": _serialize_docs(
            list(approval.supplement_invoice_document_ids or [])
        ),
        "timeline": list(approval.timeline_snapshot or []),
        "last_synced_at": approval.last_synced_at.isoformat() if approval.last_synced_at else None,
        "sync_error": approval.sync_error,
        "created_at": approval.created_at.isoformat() if approval.created_at else None,
        "totals_by_currency": {k: str(v) for k, v in total_by_currency.items()},
        "items": items_out,
    }


async def list_pending_schedules_for_feishu(
    db: AsyncSession,
    *,
    limit: int = 200,
) -> list[dict[str, Any]]:
    """Return unpaid schedules eligible for consolidated Feishu payment submission."""
    active_schedule_ids = set(
        (
            await db.execute(
                select(FeishuPaymentApprovalItem.payment_schedule_id)
                .join(FeishuPaymentApproval)
                .where(
                    FeishuPaymentApprovalItem.payment_schedule_id.is_not(None),
                    FeishuPaymentApproval.business_stage.in_(list(ACTIVE_STAGES)),
                )
            )
        )
        .scalars()
        .all()
    )

    schedules = (
        (
            await db.execute(
                select(PaymentSchedule)
                .where(
                    PaymentSchedule.status.in_(
                        [
                            ScheduleItemStatus.PLANNED.value,
                            ScheduleItemStatus.DUE.value,
                            ScheduleItemStatus.PARTIALLY_PAID.value,
                        ]
                    )
                )
                .options(
                    selectinload(PaymentSchedule.contract).selectinload(Contract.supplier),
                    selectinload(PaymentSchedule.contract).selectinload(Contract.company),
                )
                .order_by(
                    PaymentSchedule.planned_date.asc().nullslast(),
                    PaymentSchedule.created_at.desc(),
                )
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )

    visible_schedules = [s for s in schedules if s.id not in active_schedule_ids]
    if not visible_schedules:
        return []

    # Batch-load all referenced POs (from schedule.po_id or schedule.contract.po_id).
    po_ids: set[UUID] = set()
    po_only_ids: set[UUID] = set()
    for s in visible_schedules:
        if s.contract and s.contract.po_id:
            po_ids.add(s.contract.po_id)
        if s.po_id:
            po_ids.add(s.po_id)
            if s.contract is None:
                po_only_ids.add(s.po_id)

    pos_by_id: dict[UUID, PurchaseOrder] = {}
    if po_ids:
        po_rows = (
            (
                await db.execute(
                    select(PurchaseOrder)
                    .where(PurchaseOrder.id.in_(list(po_ids)))
                    .options(
                        selectinload(PurchaseOrder.supplier),
                        selectinload(PurchaseOrder.company),
                        selectinload(PurchaseOrder.pr),
                        selectinload(PurchaseOrder.items),
                    )
                )
            )
            .scalars()
            .all()
        )
        pos_by_id = {p.id: p for p in po_rows}

    # For schedules attached directly to a PO, resolve linked contracts in batch so
    # hover previews can offer both contract and PO detail links.
    contract_by_po_id: dict[UUID, Contract] = {}
    if po_only_ids:
        direct_contracts = (
            (
                await db.execute(
                    select(Contract)
                    .where(Contract.po_id.in_(list(po_only_ids)))
                    .options(
                        selectinload(Contract.supplier),
                        selectinload(Contract.company),
                    )
                )
            )
            .scalars()
            .all()
        )
        for c in direct_contracts:
            contract_by_po_id.setdefault(c.po_id, c)

        unresolved_po_ids = [pid for pid in po_only_ids if pid not in contract_by_po_id]
        if unresolved_po_ids:
            links = (
                (
                    await db.execute(
                        select(POContractLink)
                        .where(POContractLink.po_id.in_(unresolved_po_ids))
                        .options(
                            selectinload(POContractLink.contract).selectinload(Contract.supplier),
                            selectinload(POContractLink.contract).selectinload(Contract.company),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for lk in links:
                if lk.contract:
                    contract_by_po_id.setdefault(lk.po_id, lk.contract)

    from app.services import recurring_spend as rec_svc

    out: list[dict[str, Any]] = []
    for s in visible_schedules:
        contract = s.contract or (contract_by_po_id.get(s.po_id) if s.po_id else None)
        if not rec_svc.is_recurring_schedule_eligible_for_payment(s, contract):
            continue
        po_id = s.po_id or (contract.po_id if contract else None)
        po = pos_by_id.get(po_id) if po_id else None
        preview = _entity_preview_fields(contract, po)
        eff_amt = rec_svc.effective_schedule_amount(s)
        out.append(
            {
                "schedule_id": str(s.id),
                "installment_no": s.installment_no,
                "label": s.label,
                "billing_period": s.billing_period,
                "bill_number": s.bill_number,
                "status": s.status,
                "planned_amount": str(eff_amt),
                "planned_date": s.planned_date.isoformat() if s.planned_date else None,
                "currency": (contract.currency if contract else (po.currency if po else "CNY")),
                **preview,
            }
        )
    return out


async def subscribe_payment_approval_events(db: AsyncSession) -> dict[str, Any]:
    enabled, _wf, approval_code = await _require_feishu_payment_config(db)
    if not enabled or not approval_code:
        raise HTTPException(400, "feishu.approval_code_missing")

    feishu = await _make_approval_client(db)
    try:
        resp = await feishu.subscribe_approval_events(approval_code)
        already = bool(resp.get("already_subscribed")) if isinstance(resp, dict) else False
        return {
            "subscribed": True,
            "approval_code": approval_code,
            "already_subscribed": already,
        }
    except FeishuError as err:
        # 1390007 = approval already subscribed (idempotent success).
        if err.code == 1390007 or "already subscribed" in str(err).lower():
            return {
                "subscribed": True,
                "approval_code": approval_code,
                "already_subscribed": True,
            }
        raise HTTPException(502, f"feishu.subscribe_failed: {err}") from err
    finally:
        await feishu.close()
