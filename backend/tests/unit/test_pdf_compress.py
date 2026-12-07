"""Compression must never be the reason an upload fails."""

from __future__ import annotations

import pytest

from app.services import pdf_compress

# A tiny, structurally valid-enough PDF: the point is that compression is a
# no-op on files it cannot improve, not that ghostscript handles this example.
TINY_PDF = b"""%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF
"""


async def test_non_pdf_content_is_returned_untouched(seeded_db_session):
    payload = b"not a pdf at all"

    result = await pdf_compress.compress_pdf_if_worthwhile(seeded_db_session, payload, "image/png")

    assert result is payload


async def test_non_pdf_mime_is_skipped_even_with_pdf_magic(seeded_db_session):
    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, TINY_PDF, "text/plain"
    )

    assert result is TINY_PDF


@pytest.mark.parametrize("payload", [TINY_PDF, b"%PDF-1.4\ntruncated"])
async def test_failure_keeps_the_original_bytes(seeded_db_session, payload):
    """Whatever ghostscript makes of it, the caller gets usable bytes back."""
    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, payload, "application/pdf"
    )

    assert isinstance(result, bytes)
    assert result.startswith(b"%PDF")


async def test_invoice_category_is_never_compressed(seeded_db_session, monkeypatch):
    """Invoices carry tax signatures & CJK fonts and must ALWAYS stay bit-for-bit intact."""
    called = False

    async def _boom(*_args, **_kwargs):
        nonlocal called
        called = True
        return b"%PDF-1.5 compressed"

    monkeypatch.setattr(pdf_compress, "_run_ghostscript", _boom)
    big_invoice_pdf = TINY_PDF + (b"0" * (2 * 1024 * 1024))

    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, big_invoice_pdf, "application/pdf", doc_category="invoice"
    )
    assert result is big_invoice_pdf
    assert called is False


async def test_small_pdf_below_min_size_is_never_compressed(seeded_db_session, monkeypatch):
    called = False

    async def _boom(*_args, **_kwargs):
        nonlocal called
        called = True
        return b"%PDF-1.5 smaller"

    monkeypatch.setattr(pdf_compress, "_run_ghostscript", _boom)
    small_pdf = TINY_PDF + (b"x" * 120_000)

    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, small_pdf, "application/pdf", doc_category="contract"
    )
    assert result is small_pdf
    assert called is False


@pytest.mark.parametrize(
    "marker",
    [
        b"/ByteRange [0 10 20 30] /Sig",
        b"/EmbeddedFiles << >>",
        b"/BaseFont /STSong-Light-UniGB-UCS2-H",
    ],
)
async def test_signed_embedded_or_cjk_cid_pdfs_are_never_compressed(
    seeded_db_session, monkeypatch, marker
):
    called = False

    async def _boom(*_args, **_kwargs):
        nonlocal called
        called = True
        return b"%PDF-1.5 smaller"

    monkeypatch.setattr(pdf_compress, "_run_ghostscript", _boom)
    big_pdf = TINY_PDF + marker + (b"0" * (2 * 1024 * 1024))

    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, big_pdf, "application/pdf", doc_category="contract"
    )
    assert result is big_pdf
    assert called is False
