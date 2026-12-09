"""Contract attachments with OCR text extraction for full-text search.

Reuses documents module for physical storage; contract_documents is a M:N link
that also carries the OCR-extracted plain text for later search.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import cast
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import Text, desc, func, literal_column, or_, select
from sqlalchemy import cast as sql_cast
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import (
    AuditLog,
    Contract,
    ContractDocument,
    ContractVersion,
    Document,
    PurchaseOrder,
    Supplier,
    User,
)
from app.services import contract_extract as extract_svc
from app.services import documents as doc_svc
from app.services.system_params import system_params


async def attach_document_to_contract(
    db: AsyncSession,
    actor_id: UUID,
    contract_id: UUID,
    document_id: UUID,
    role: str = "scan",
    run_ocr: bool = True,
) -> ContractDocument:
    contract = await db.get(Contract, contract_id)
    if contract is None:
        raise HTTPException(404, "contract.not_found")
    document = await db.get(Document, document_id)
    if document is None:
        raise HTTPException(404, "document.not_found")

    existing = (
        await db.execute(
            select(ContractDocument).where(
                ContractDocument.contract_id == contract_id,
                ContractDocument.document_id == document_id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        return existing

    actor = await db.get(User, actor_id)

    ocr_text: str | None = None
    if run_ocr:
        try:
            content = await doc_svc.read_document_bytes(document)
            from app.db import AsyncSessionLocal

            async with AsyncSessionLocal() as ocr_db:
                extracted = await extract_svc.extract_contract(
                    ocr_db,
                    None,
                    document.id,
                    content,
                    document.content_type,
                    document.original_filename,
                )
            if extracted.error:
                raise ValueError(extracted.error)
            parts: list[str] = []
            for field_name in (
                "contract_number",
                "title",
                "supplier_name",
                "supplier_contact",
                "supplier_phone",
                "start_date",
                "end_date",
                "total_amount",
                "payment_terms",
                "delivery_terms",
                "description",
            ):
                val = getattr(extracted, field_name, None)
                if val:
                    parts.append(str(val))
            for line in extracted.lines or []:
                if line.item_name:
                    parts.append(line.item_name)
                if line.spec:
                    parts.append(line.spec)
            ocr_text = "\n".join(parts) if parts else None
        except Exception:
            pass

    link = ContractDocument(
        contract_id=contract_id,
        document_id=document_id,
        role=role,
        ocr_text=None,
        display_order=0,
    )
    db.add(link)
    db.add(
        AuditLog(
            actor_id=actor_id,
            actor_name=actor.display_name if actor else None,
            event_type="contract.document_attached",
            resource_type="contract",
            resource_id=str(contract_id),
            metadata_json={"document_id": str(document_id), "ocr_chars": 0},
        )
    )
    await db.commit()

    if run_ocr:
        try:
            from app.db import AsyncSessionLocal

            content = await doc_svc.read_document_bytes(document)
            async with AsyncSessionLocal() as ocr_db:
                extracted = await extract_svc.extract_contract(
                    ocr_db, actor, content, document.content_type, document.original_filename
                )
            parts: list[str] = []
            for field_name in (
                "contract_number",
                "title",
                "supplier_name",
                "supplier_contact",
                "supplier_phone",
                "start_date",
                "end_date",
                "total_amount",
                "payment_terms",
                "delivery_terms",
                "description",
            ):
                val = getattr(extracted, field_name, None)
                if val:
                    parts.append(str(val))
            for line in extracted.lines or []:
                if line.item_name:
                    parts.append(line.item_name)
                if line.spec:
                    parts.append(line.spec)
            ocr_text = "\n".join(parts) if parts else None
            if ocr_text:
                link.ocr_text = ocr_text
                await db.commit()
        except Exception:
            await db.rollback()

    return link


async def list_contract_documents(
    db: AsyncSession, contract_id: UUID
) -> list[tuple[ContractDocument, Document]]:
    rows = (
        await db.execute(
            select(ContractDocument, Document)
            .join(Document, Document.id == ContractDocument.document_id)
            .where(ContractDocument.contract_id == contract_id)
            .order_by(ContractDocument.display_order, ContractDocument.created_at)
        )
    ).all()
    return [(cd, d) for cd, d in rows]


def _match_snippet(text: str, query: str, *, radius: int = 30, width: int = 200) -> str:
    """Return a window around ``query`` inside ``text``, or "" when it is absent."""
    if not text:
        return ""
    index = text.lower().find(query)
    if index < 0:
        return ""
    start = max(0, index - radius)
    return text[start : start + width]


async def search_contracts(
    db: AsyncSession,
    query: str,
    limit: int = 50,
    *,
    actor: User | None = None,
) -> list[dict[str, object]]:
    """Search contracts by number, title, notes, supplier, PO number or OCR text.

    ``contracts.search_text`` only covers columns of the contract row itself, so
    supplier names and PO numbers are matched here with explicit joins — those
    are the two things buyers search by most often.
    """
    if not query.strip():
        return []
    normalized_query = query.strip()
    pattern = f"%{normalized_query}%"
    contract_search_text = literal_column("contracts.search_text", type_=Text())
    contract_search_vector = literal_column("contracts.search_vector", type_=postgresql.TSVECTOR())
    document_search_text = literal_column("contract_documents.search_text", type_=Text())
    document_search_vector = literal_column(
        "contract_documents.search_vector", type_=postgresql.TSVECTOR()
    )
    tsquery = func.websearch_to_tsquery("simple", normalized_query)
    supplier_score = func.similarity(
        func.coalesce(sql_cast(Supplier.name, Text), ""), normalized_query
    )
    contract_score = func.greatest(
        func.ts_rank_cd(contract_search_vector, tsquery),
        func.similarity(contract_search_text, normalized_query),
        supplier_score,
    )
    document_score = func.greatest(
        func.ts_rank_cd(document_search_vector, tsquery),
        func.similarity(document_search_text, normalized_query),
    )
    stmt = (
        select(
            Contract,
            ContractDocument,
            Supplier.name.label("supplier_name"),
            PurchaseOrder.po_number.label("po_number"),
            contract_score.label("contract_score"),
            document_score.label("document_score"),
        )
        .outerjoin(ContractDocument, ContractDocument.contract_id == Contract.id)
        .outerjoin(Supplier, Supplier.id == Contract.supplier_id)
        .outerjoin(PurchaseOrder, PurchaseOrder.id == Contract.po_id)
        .where(
            or_(
                contract_search_vector.op("@@")(tsquery),
                contract_search_text.ilike(pattern),
                document_search_vector.op("@@")(tsquery),
                document_search_text.ilike(pattern),
                Supplier.name.ilike(pattern),
                PurchaseOrder.po_number.ilike(pattern),
            )
        )
    )

    # Row-level scoping: reuse unified visible_contract_id_subquery (po_linked + recurring_service).
    if actor is not None:
        from app.core.scoping import visible_contract_id_subquery

        visible_contract_ids = await visible_contract_id_subquery(db, actor)
        if visible_contract_ids is not None:
            stmt = stmt.where(Contract.id.in_(visible_contract_ids))

    rows = (
        await db.execute(
            stmt.order_by(
                desc(func.greatest(contract_score, document_score)),
                Contract.created_at.desc(),
            ).limit(limit)
        )
    ).all()
    results: dict[UUID, dict[str, object]] = {}
    lowered_query = normalized_query.lower()
    typed_rows = cast(
        list[
            tuple[
                Contract,
                ContractDocument | None,
                str | None,
                str | None,
                float | None,
                float | None,
            ]
        ],
        rows,
    )
    for contract, doc_link, supplier_name, po_number, contract_rank, document_rank in typed_rows:
        entry = results.setdefault(
            contract.id,
            {
                "id": str(contract.id),
                "contract_number": contract.contract_number,
                "title": contract.title,
                "status": contract.status,
                "total_amount": str(contract.total_amount),
                "expiry_date": contract.expiry_date.isoformat() if contract.expiry_date else None,
                "matched_in": [],
                "_score": 0.0,
            },
        )
        matched_in = cast(list[str], entry["matched_in"])
        entry["_score"] = max(
            cast(float, entry["_score"]), float(contract_rank or 0), float(document_rank or 0)
        )
        # Report the matched *text*, not just the field name: a results list where
        # every tag reads "supplier" tells the user nothing about why it matched.
        for field, value in (
            ("title", contract.title),
            ("contract_number", contract.contract_number),
            ("notes", contract.notes),
            ("supplier", supplier_name),
            ("po_number", po_number),
            ("ocr", doc_link.ocr_text if doc_link else None),
        ):
            snippet = _match_snippet(value or "", lowered_query)
            if snippet:
                matched_in.append(f"{field}:…{snippet}…")
    return sorted(
        results.values(), key=lambda item: cast(float, item.get("_score", 0.0)), reverse=True
    )


async def expiring_contracts(db: AsyncSession, within_days: int | None = None) -> list[Contract]:
    resolved_within_days = (
        within_days
        if within_days is not None
        else await system_params.get_int(db, "contract.expiry_reminder_days")
    )
    today = datetime.now(UTC).date()
    cutoff = today + timedelta(days=resolved_within_days)
    rows = (
        (
            await db.execute(
                select(Contract)
                .options(selectinload(Contract.supplier))
                .where(
                    Contract.status == "active",
                    Contract.expiry_date.isnot(None),
                    Contract.expiry_date >= today,
                    Contract.expiry_date <= cutoff,
                )
                .order_by(Contract.expiry_date)
            )
        )
        .scalars()
        .all()
    )
    return list(rows)


def to_dict(cd: ContractDocument, d: Document) -> dict[str, object]:
    return {
        "document_id": str(cd.document_id),
        "role": cd.role,
        "display_order": cd.display_order,
        "has_ocr": bool(cd.ocr_text),
        "ocr_chars": len(cd.ocr_text or ""),
        "original_filename": d.original_filename,
        "content_type": d.content_type,
        "file_size": d.file_size,
    }


def contract_snapshot(contract: Contract) -> dict[str, object]:
    return {
        "contract_number": contract.contract_number,
        "contract_type": getattr(contract, "contract_type", "po_linked"),
        "po_id": str(contract.po_id) if contract.po_id else None,
        "supplier_id": str(contract.supplier_id),
        "company_id": str(contract.company_id) if contract.company_id else None,
        "title": contract.title,
        "current_version": contract.current_version,
        "status": contract.status,
        "currency": contract.currency,
        "total_amount": str(contract.total_amount),
        "service_category": getattr(contract, "service_category", None),
        "billing_mode": getattr(contract, "billing_mode", None),
        "billing_cycle": getattr(contract, "billing_cycle", None),
        "estimated_period_amount": (
            str(contract.estimated_period_amount)
            if getattr(contract, "estimated_period_amount", None) is not None
            else None
        ),
        "monthly_budget_cap": (
            str(contract.monthly_budget_cap)
            if getattr(contract, "monthly_budget_cap", None) is not None
            else None
        ),
        "cost_center_id": (
            str(contract.cost_center_id) if getattr(contract, "cost_center_id", None) else None
        ),
        "owner_id": str(contract.owner_id) if getattr(contract, "owner_id", None) else None,
        "signed_date": contract.signed_date.isoformat() if contract.signed_date else None,
        "effective_date": contract.effective_date.isoformat() if contract.effective_date else None,
        "expiry_date": contract.expiry_date.isoformat() if contract.expiry_date else None,
        "notes": contract.notes,
    }


async def create_contract_version(
    db: AsyncSession,
    *,
    contract: Contract,
    actor: User,
    change_type: str,
    change_reason: str | None = None,
    change_summary: str | None = None,
) -> ContractVersion:
    version = ContractVersion(
        contract_id=contract.id,
        version_number=contract.current_version,
        change_type=change_type,
        change_reason=change_reason,
        change_summary=change_summary,
        snapshot_json=contract_snapshot(contract),
        changed_by_id=actor.id,
    )
    db.add(version)
    await db.flush()
    return version


async def list_contract_versions(db: AsyncSession, contract_id: UUID) -> list[ContractVersion]:
    rows = (
        (
            await db.execute(
                select(ContractVersion)
                .where(ContractVersion.contract_id == contract_id)
                .order_by(desc(ContractVersion.version_number), desc(ContractVersion.created_at))
            )
        )
        .scalars()
        .all()
    )
    return list(rows)


async def get_contract_version(
    db: AsyncSession, contract_id: UUID, version_number: int
) -> ContractVersion | None:
    row = (
        await db.execute(
            select(ContractVersion).where(
                ContractVersion.contract_id == contract_id,
                ContractVersion.version_number == version_number,
            )
        )
    ).scalar_one_or_none()
    return row


async def remove_contract_document(db: AsyncSession, contract_id: UUID, document_id: UUID) -> None:
    link = (
        await db.execute(
            select(ContractDocument).where(
                ContractDocument.contract_id == contract_id,
                ContractDocument.document_id == document_id,
            )
        )
    ).scalar_one_or_none()
    if link is None:
        raise HTTPException(404, "document.not_found")
    await db.delete(link)
    await db.commit()
