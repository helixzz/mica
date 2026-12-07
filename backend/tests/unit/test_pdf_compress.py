"""Compression must only touch heavy image-only scanned PDFs, never text PDFs."""

from __future__ import annotations

import io

import pymupdf
import pytest
from PIL import Image

from app.services import pdf_compress

TINY_PDF = b"""%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF
"""


def _make_text_pdf(*, pad_to_bytes: int = 0) -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text(
        (72, 72),
        "Electronic VAT Invoice #26312000006158888416 - ACME Hardware Co - Total 6,750,000.00 CNY",
    )
    raw = doc.tobytes()
    doc.close()
    if pad_to_bytes > len(raw):
        # Append a benign PDF comment padding so the PDF stays valid and crosses size thresholds.
        raw += b"\n%" + (b"0" * (pad_to_bytes - len(raw)))
    return raw


def _make_image_only_scan_pdf(*, width: int = 1200, height: int = 1600) -> bytes:
    img = Image.new("RGB", (width, height), color=(240, 235, 228))
    # Draw high-frequency pixel noise so the uncompressed PNG/bitmap is large (> 1 MiB).
    px = img.load()
    for y in range(0, height, 2):
        for x in range(0, width, 2):
            px[x, y] = ((x * 37) % 256, (y * 53) % 256, ((x + y) * 19) % 256)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    img_bytes = buf.getvalue()

    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_image(page.rect, stream=img_bytes)
    raw = doc.tobytes()
    doc.close()
    return raw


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
    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, payload, "application/pdf"
    )
    assert isinstance(result, bytes)
    assert result.startswith(b"%PDF")


async def test_text_pdf_is_never_compressed_regardless_of_category_or_size(
    seeded_db_session, monkeypatch
):
    """Digital/text-bearing PDFs (invoices, contracts, quotes) must NEVER be re-encoded."""
    called = False

    async def _boom(*_args, **_kwargs):
        nonlocal called
        called = True
        return b"%PDF-1.5 smaller"

    monkeypatch.setattr(pdf_compress, "_run_ghostscript", _boom)
    big_text_pdf = _make_text_pdf(pad_to_bytes=1_200_000)

    for category in ("invoice", "contract", "other", "shipment"):
        result = await pdf_compress.compress_pdf_if_worthwhile(
            seeded_db_session, big_text_pdf, "application/pdf", doc_category=category
        )
        assert result is big_text_pdf
    assert called is False


async def test_small_scan_pdf_below_min_size_is_skipped(seeded_db_session, monkeypatch):
    called = False

    async def _boom(*_args, **_kwargs):
        nonlocal called
        called = True
        return b"%PDF-1.5 smaller"

    monkeypatch.setattr(pdf_compress, "_run_ghostscript", _boom)
    small_scan = _make_image_only_scan_pdf(width=200, height=200)
    assert len(small_scan) < 1024 * 1024

    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, small_scan, "application/pdf", doc_category="contract"
    )
    assert result is small_scan
    assert called is False


async def test_heavy_image_only_scan_pdf_is_compressed(seeded_db_session, monkeypatch):
    """A genuine >1 MiB image-only scan with no text layer IS routed to Ghostscript."""
    called = False
    compressed_stub = b"%PDF-1.5 compressed-scan-output"

    async def _fake_gs(_content, **_kwargs):
        nonlocal called
        called = True
        return compressed_stub

    monkeypatch.setattr(pdf_compress, "_run_ghostscript", _fake_gs)
    monkeypatch.setattr(pdf_compress.shutil, "which", lambda _cmd: "/usr/bin/gs")

    heavy_scan = _make_image_only_scan_pdf(width=1200, height=1600)
    if len(heavy_scan) < 1_100_000:
        heavy_scan += b"\n%" + (b"0" * (1_100_000 - len(heavy_scan)))

    should, reason = pdf_compress._classify_pdf_for_compression(heavy_scan)
    assert should is True, reason

    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, heavy_scan, "application/pdf", doc_category="contract"
    )
    assert called is True
    assert result == compressed_stub


@pytest.mark.parametrize(
    "marker",
    [
        b"/ByteRange [0 10 20 30] /Sig",
        b"/EmbeddedFiles << >>",
    ],
)
async def test_signed_or_embedded_scan_pdf_is_never_compressed(
    seeded_db_session, monkeypatch, marker
):
    called = False

    async def _boom(*_args, **_kwargs):
        nonlocal called
        called = True
        return b"%PDF-1.5 smaller"

    monkeypatch.setattr(pdf_compress, "_run_ghostscript", _boom)
    scan_with_sig = _make_image_only_scan_pdf(width=200, height=200) + b"\n%" + marker
    scan_with_sig += b"0" * (1_100_000 - len(scan_with_sig))

    result = await pdf_compress.compress_pdf_if_worthwhile(
        seeded_db_session, scan_with_sig, "application/pdf", doc_category="contract"
    )
    assert result is scan_with_sig
    assert called is False
