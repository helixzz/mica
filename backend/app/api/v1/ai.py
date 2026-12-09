from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import CurrentUser
from app.db import get_db
from app.models import Document
from app.schemas import AIFeaturePromptIn, InvoiceExtractOut, RfqQuoteExtractOut
from app.services import ai as ai_svc
from app.services import documents as doc_svc
from app.services import invoice_extract as extract_svc

router = APIRouter()


@router.post("/ai/stream", tags=["ai"])
async def ai_stream(
    payload: AIFeaturePromptIn,
    request: Request,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    if payload.feature_code == "pr_description_polish":
        prompt = ai_svc.render_prompt("pr_description_polish", draft=payload.draft or "")
    else:
        query = payload.query or ""
        from sqlalchemy import select

        from app.models import CatalogVisibility, Item, UserRole

        item_stmt = select(Item).where(Item.is_deleted.is_(False), Item.is_enabled.is_(True))
        if user.role == UserRole.REQUESTER.value:
            item_stmt = item_stmt.where(Item.catalog_visibility == CatalogVisibility.PUBLIC.value)
        items = (await db.execute(item_stmt.order_by(Item.name).limit(30))).scalars().all()
        catalog = (
            "\n".join(f"{i.code} | {i.name} | {i.specification or ''}" for i in items)
            or "(catalog empty)"
        )
        prompt = ai_svc.render_prompt("sku_suggest", query=query, catalog=catalog)

    async def event_generator():
        try:
            async for chunk in ai_svc.stream_feature(db, user, payload.feature_code, prompt):
                if await request.is_disconnected():
                    break
                yield f"data: {chunk}\n\n"
        finally:
            yield "event: done\ndata: [DONE]\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.post("/ai/rfq-quote-extract", response_model=RfqQuoteExtractOut)
async def rfq_quote_extract(
    document_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    """Preview the price table on a supplier's scanned quotation.

    Writes nothing: the numbers are for a person to check before they would ever
    reach price history.
    """
    from app.services import rfq_quote_extract as extract_svc

    document = await db.get(Document, document_id)
    if document is None:
        raise HTTPException(404, "document.not_found")
    doc_svc.ensure_document_access(document, user)
    content = await doc_svc.read_document_bytes(document)
    payload = await extract_svc.extract_rfq_quote(
        db, user, content, document.content_type or "", document.file_name or ""
    )
    return RfqQuoteExtractOut(**payload)


@router.post("/ai/invoice-extract", response_model=InvoiceExtractOut, tags=["ai"])
async def ai_invoice_extract(
    document_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.models import Document

    doc = await db.get(Document, document_id)
    if doc is None or doc.deleted_at is not None:
        raise HTTPException(404, "document.not_found")
    doc_svc.ensure_document_access(doc, user)
    content = await doc_svc.read_document_bytes(doc)
    result = await extract_svc.extract_invoice(
        db, user, content, doc.content_type, doc.original_filename
    )
    await db.commit()
    return InvoiceExtractOut(**extract_svc.to_dict(result))


@router.post("/ai/contract-extract", tags=["ai"])
async def ai_contract_extract(
    document_id: UUID,
    user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from app.services import contract_extract as contract_extract_svc

    doc = await doc_svc.get_document(db, document_id)
    if not doc:
        raise HTTPException(404, "document.not_found")

    doc_svc.ensure_document_access(doc, user)
    content = await doc_svc.read_document_bytes(doc)
    result = await contract_extract_svc.extract_contract(
        db, user, document_id, content, doc.content_type, doc.original_filename
    )
    return {
        "contract_number": result.contract_number,
        "title": result.title,
        "supplier_name": result.supplier_name,
        "supplier_contact": result.supplier_contact,
        "supplier_phone": result.supplier_phone,
        "supplier_id": result.supplier_id,
        "start_date": result.start_date,
        "end_date": result.end_date,
        "total_amount": result.total_amount,
        "payment_terms": result.payment_terms,
        "delivery_terms": result.delivery_terms,
        "items_text": result.items_text,
        "description": result.description,
        "language": result.language,
        "error": result.error,
    }


@router.get("/ai/features-available", tags=["ai"])
async def list_available_features(
    _user: CurrentUser,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    from sqlalchemy import select

    from app.models import AIFeatureRouting, AIModel

    rows = (
        await db.execute(
            select(
                AIFeatureRouting.feature_code,
                AIFeatureRouting.enabled,
                AIModel.is_active.label("model_active"),
            ).outerjoin(AIModel, AIFeatureRouting.primary_model_id == AIModel.id)
        )
    ).all()
    return {r.feature_code: r.enabled and (r.model_active is True) for r in rows}
