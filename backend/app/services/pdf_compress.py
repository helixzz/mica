"""Shrink image-only scanned PDFs on upload.

Contracts often arrive as raw scanner output: a handful of pages, one huge
300/600 DPI raster image per page, no text layer, tens of megabytes.
Ghostscript re-encodes those page images at a lower resolution and JPEG
quality so the scan stays legible while dropping by an order of magnitude.

Safety rules (content-based, category-agnostic):

* **Only image-only scanned PDFs are touched.** Any digital / text-born PDF
  (e-invoices, exported contracts, quotes, receipts — anything carrying real
  text characters) is ALWAYS stored bit-for-bit untouched so fonts, CJK
  encoding, layout, and searchability can never be damaged.
* **Signed PDFs and PDFs with embedded files** (e.g. digital signatures
  ``/ByteRange`` + ``/Sig`` or Chinese e-invoice embedded XML) are ALWAYS
  stored untouched so cryptographic validity is preserved.
* **Small PDFs (< 1 MiB by default)** are skipped — only genuinely heavy
  scanned PDFs are worth re-encoding.
* Missing ``gs`` or any failure degrades to storing the original bytes,
  and compressed output is kept only if it saves at least 5%.
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import tempfile
from pathlib import Path

import pymupdf
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.system_params import system_params

logger = logging.getLogger(__name__)

PDF_MIME = "application/pdf"
# Keep the compressed result only when it saves at least 5%.
_WORTH_KEEPING = 0.95
_TIMEOUT_SECONDS = 120
_MIN_DPI = 96
_MIN_QUALITY = 40
# Real multi-page scanned PDFs that benefit from downsampling are >= 1 MiB.
_DEFAULT_MIN_SIZE_BYTES = 1 * 1024 * 1024
# A PDF with more than this many non-whitespace text characters across its
# pages is treated as a text-bearing digital PDF, not a raw image scan.
_MAX_SCAN_TEXT_CHARS = 20


def _classify_pdf_for_compression(content: bytes) -> tuple[bool, str]:
    """Return ``(should_compress, reason)`` based strictly on PDF content.

    Only pure image-based scans without digital signatures or embedded files
    return ``True``. Every text-born PDF (e-invoices, Word/Excel exports,
    digital contracts, receipts) returns ``False``.
    """
    if b"/ByteRange" in content and b"/Sig" in content:
        return False, "digital_signature"
    if b"/EmbeddedFiles" in content:
        return False, "embedded_files"

    try:
        doc = pymupdf.open(stream=content, filetype="pdf")
    except Exception:
        return False, "unreadable_pdf"

    try:
        if doc.page_count == 0:
            return False, "empty_pdf"
        if getattr(doc, "embfile_count", lambda: 0)() > 0:
            return False, "embedded_files"

        total_text_chars = 0
        image_pages = 0
        for page in doc:
            text = "".join(page.get_text("text").split())
            total_text_chars += len(text)
            if total_text_chars > _MAX_SCAN_TEXT_CHARS:
                return False, f"text_pdf:{total_text_chars}_chars"
            if page.get_images():
                image_pages += 1

        if image_pages == 0:
            return False, "no_images"
        return True, f"scanned_images:{image_pages}_pages"
    finally:
        doc.close()


def _refinement_ladder(dpi: int, quality: int) -> list[tuple[int, int]]:
    """Fallbacks used only when a target size was requested and missed."""
    return [
        (max(_MIN_DPI, int(dpi * 0.8)), max(_MIN_QUALITY, quality - 10)),
        (max(_MIN_DPI, int(dpi * 0.6)), max(_MIN_QUALITY, quality - 20)),
    ]


async def compress_pdf_if_worthwhile(
    db: AsyncSession,
    content: bytes,
    content_type: str,
    *,
    doc_category: str | None = None,
) -> bytes:
    """Return the bytes to store: compressed for heavy image-only scans, unchanged otherwise."""
    _ = doc_category  # Compression decision is strictly content-based, not category-based.
    if content_type != PDF_MIME or not content.startswith(b"%PDF"):
        return content
    try:
        if not await system_params.get_bool_or(db, "pdf_compress.enabled", True):
            return content
        min_size_bytes = await system_params.get_int_or(
            db, "pdf_compress.min_size_bytes", _DEFAULT_MIN_SIZE_BYTES
        )
        if len(content) < min_size_bytes:
            return content
        should_compress, reason = _classify_pdf_for_compression(content)
        if not should_compress:
            logger.info("pdf compression skipped (%s) to preserve fidelity", reason)
            return content
        if shutil.which("gs") is None:
            logger.debug("ghostscript not installed; storing PDF as-is")
            return content
        dpi = await system_params.get_int_or(db, "pdf_compress.image_dpi", 200)
        quality = await system_params.get_int_or(db, "pdf_compress.jpeg_quality", 65)
        grayscale = await system_params.get_bool_or(db, "pdf_compress.grayscale", False)
        target_mb = await system_params.get_int_or(db, "pdf_compress.target_size_mb", 0)
    except Exception:
        logger.warning("could not read pdf compression settings", exc_info=True)
        return content

    try:
        best = await _run_ghostscript(content, dpi=dpi, quality=quality, grayscale=grayscale)
    except Exception:
        logger.warning("pdf compression failed; keeping the original bytes", exc_info=True)
        return content

    target_bytes = target_mb * 1024 * 1024 if target_mb > 0 else 0
    if target_bytes and best and len(best) > target_bytes:
        for step_dpi, step_quality in _refinement_ladder(dpi, quality):
            try:
                candidate = await _run_ghostscript(
                    content, dpi=step_dpi, quality=step_quality, grayscale=grayscale
                )
            except Exception:
                logger.warning("pdf refinement step failed", exc_info=True)
                break
            if candidate and len(candidate) < (len(best) if best else len(content)):
                best = candidate
            if best and len(best) <= target_bytes:
                break

    if best is None or len(best) >= len(content) * _WORTH_KEEPING:
        return content
    logger.info(
        "pdf compressed %d -> %d bytes (dpi=%s, jpegq=%s, gray=%s, target=%sMB)",
        len(content),
        len(best),
        dpi,
        quality,
        grayscale,
        target_mb or "-",
    )
    return best


async def _run_ghostscript(
    content: bytes, *, dpi: int, quality: int, grayscale: bool = False
) -> bytes | None:
    with tempfile.TemporaryDirectory() as workspace:
        source = Path(workspace) / "in.pdf"
        target = Path(workspace) / "out.pdf"
        source.write_bytes(content)

        command = [
            "gs",
            "-q",
            "-dNOPAUSE",
            "-dBATCH",
            "-dSAFER",
            "-sDEVICE=pdfwrite",
            "-dCompatibilityLevel=1.5",
            "-dPDFSETTINGS=/ebook",
            "-dColorImageDownsampleThreshold=1.0",
            "-dGrayImageDownsampleThreshold=1.0",
            f"-dColorImageResolution={dpi}",
            f"-dGrayImageResolution={dpi}",
            f"-dJPEGQ={quality}",
            *(
                ["-sColorConversionStrategy=Gray", "-dProcessColorModel=/DeviceGray"]
                if grayscale
                else []
            ),
            f"-sOutputFile={target}",
            str(source),
        ]
        process = await asyncio.create_subprocess_exec(
            *command,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            await asyncio.wait_for(process.wait(), timeout=_TIMEOUT_SECONDS)
        except TimeoutError:
            process.kill()
            await process.wait()
            logger.warning("ghostscript timed out after %ss", _TIMEOUT_SECONDS)
            return None

        if process.returncode != 0 or not target.exists():
            return None
        return target.read_bytes()
