# pyright: reportUnknownParameterType=false, reportMissingParameterType=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnusedCallResult=false, reportPrivateUsage=false, reportFunctionMemberAccess=false, reportArgumentType=false, reportUnannotatedClassAttribute=false, reportOptionalSubscript=false, reportAny=false, reportUnknownLambdaType=false

"""Tests for document template generation helpers."""

from decimal import Decimal
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.services import document_templates as svc


class _ScalarResult:
    def __init__(self, values):
        self._values = values

    def all(self):
        return list(self._values)


class _ExecResult:
    def __init__(self, *, scalar_one_or_none=None, scalars=None):
        self._scalar_one_or_none = scalar_one_or_none
        self._scalars = scalars if scalars is not None else []

    def scalar_one_or_none(self):
        return self._scalar_one_or_none

    def scalars(self):
        return _ScalarResult(self._scalars)


def test_extract_placeholders_from_filename_only():
    placeholders = svc.extract_placeholders(
        None, "财务付款表_[PO编号]_[付款期次]_[付款日期YYYYMMDD]"
    )
    assert placeholders == ["PO编号", "付款期次", "付款日期YYYYMMDD"]


def test_extract_placeholders_preserves_order_and_deduplicates():
    placeholders = svc.extract_placeholders(
        None,
        "[A]-[B]-[A]-[C]",
    )
    assert placeholders == ["A", "B", "C"]


def test_extract_placeholders_ignores_multiline_square_brackets():
    placeholders = svc.extract_placeholders(None, "[line1\nline2]")
    assert placeholders == []


def test_extract_placeholders_from_xlsx_cells():
    from io import BytesIO

    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    sheet["A1"] = "[PO编号]"
    sheet["B2"] = "金额：[本期付款金额(大写)]"
    buf = BytesIO()
    workbook.save(buf)

    placeholders = svc.extract_placeholders(buf.getvalue(), "Form_[付款日期YYYYMMDD]")

    assert placeholders == ["付款日期YYYYMMDD", "PO编号", "本期付款金额(大写)"]


def _xlsx_bytes() -> bytes:
    from io import BytesIO

    from openpyxl import Workbook

    workbook = Workbook()
    workbook.active["A1"] = "[PO编号]"
    buf = BytesIO()
    workbook.save(buf)
    return buf.getvalue()


def _docx_bytes() -> bytes:
    from io import BytesIO

    from docx import Document as DocxDocument

    document = DocxDocument()
    document.add_paragraph("收款方：[收款单位名称]")
    buf = BytesIO()
    document.save(buf)
    return buf.getvalue()


def test_detect_ooxml_kind_distinguishes_the_package_types():
    assert svc.detect_ooxml_kind(_xlsx_bytes()) == "xlsx"
    assert svc.detect_ooxml_kind(_docx_bytes()) == "docx"


def test_detect_ooxml_kind_rejects_non_packages():
    assert svc.detect_ooxml_kind(b"") is None
    assert svc.detect_ooxml_kind(b"not a zip at all") is None


def test_detect_ooxml_kind_rejects_an_unrelated_zip():
    from io import BytesIO
    from zipfile import ZipFile

    buf = BytesIO()
    with ZipFile(buf, "w") as archive:
        archive.writestr("readme.txt", "hello")
    assert svc.detect_ooxml_kind(buf.getvalue()) is None


def test_extract_placeholders_from_xlsx_does_not_log_an_error(caplog):
    """An .xlsx template must not log a docx parse failure on every generation."""
    import logging

    with caplog.at_level(logging.DEBUG, logger="app.services.document_templates"):
        placeholders = svc.extract_placeholders(_xlsx_bytes(), "Form_[付款期次]")

    assert placeholders == ["付款期次", "PO编号"]
    errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert errors == [], [r.getMessage() for r in errors]


def test_extract_placeholders_from_docx_uses_the_docx_parser(caplog):
    import logging

    with caplog.at_level(logging.DEBUG, logger="app.services.document_templates"):
        placeholders = svc.extract_placeholders(_docx_bytes(), "[PO编号]")

    assert placeholders == ["PO编号", "收款单位名称"]
    errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert errors == [], [r.getMessage() for r in errors]


def test_extract_placeholders_from_unknown_bytes_keeps_filename_only(caplog):
    import logging

    with caplog.at_level(logging.DEBUG, logger="app.services.document_templates"):
        placeholders = svc.extract_placeholders(b"\x00\x01 not ooxml", "[PO编号]")

    assert placeholders == ["PO编号"]
    errors = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert errors == [], [r.getMessage() for r in errors]


def test_render_filename_substitutes_known_placeholders():
    result = svc.render_filename(
        "财务付款表_[PO编号]_[付款期次]",
        {"PO编号": "JQ-001", "付款期次": "第1期"},
    )
    assert result == "财务付款表_JQ-001_第1期"


def test_render_filename_sanitizes_illegal_chars():
    result = svc.render_filename(
        "[A]/[B]",
        {"A": "foo<bar", "B": "baz?qux"},
    )
    assert "/" not in result
    assert "<" not in result
    assert "?" not in result


def test_substitute_xlsx_replaces_placeholders_in_cells():
    from io import BytesIO

    from openpyxl import Workbook, load_workbook

    workbook = Workbook()
    sheet = workbook.active
    sheet["A1"] = "[PO编号]"
    sheet["A2"] = "金额：[本期付款金额(大写)]"
    buf = BytesIO()
    workbook.save(buf)

    out = svc.substitute_xlsx(
        buf.getvalue(),
        {"PO编号": "PO-2026-0001", "本期付款金额(大写)": "伍佰万元整"},
    )
    loaded = load_workbook(BytesIO(out))
    sheet2 = loaded.active

    assert sheet2["A1"].value == "PO-2026-0001"
    assert sheet2["A2"].value == "金额：伍佰万元整"


def test_cn_amount_upper_zero_cents():
    assert svc.cn_amount_upper("4500000") == "肆佰伍拾万元整"


def test_cn_amount_upper_with_cents():
    assert svc.cn_amount_upper("12.34") == "壹拾贰元叁角肆分"


def test_cn_amount_upper_handles_decimal():
    assert svc.cn_amount_upper(Decimal("100.50")) == "壹佰元伍角整"


def test_cn_amount_upper_empty_input():
    assert svc.cn_amount_upper(None) == ""
    assert svc.cn_amount_upper("") == ""


def _sample_context():
    return {
        "po": {
            "po_number": "PO-2026-0001",
            "currency": "CNY",
            "total_amount": "10500000",
            "status": "confirmed",
        },
        "contract": {
            "contract_number": "ACME20260425001",
            "title": "Annual Hardware",
            "total_amount": "10500000",
            "currency": "CNY",
            "signed_date": "2026-03-01",
            "effective_date": "2026-03-01",
            "expiry_date": "2027-03-01",
            "status": "active",
        },
        "supplier": {
            "name": "Foo Corp",
            "code": "SUP-FOO",
            "tax_number": "91310000TAX",
            "contact_name": "",
            "contact_phone": "",
            "contact_email": "",
            "payee_name": "Foo Payee",
            "payee_name_effective": "Foo Payee",
            "payee_bank": "ICBC Shanghai",
            "payee_bank_account": "6222 0800 1234 5678",
        },
        "schedule": {
            "installment_no": 2,
            "label": "balance",
            "label_with_installment": "第 2 期 · balance",
            "planned_amount": "5000000",
            "planned_date": "2026-05-01",
            "actual_amount": "5000000",
            "actual_date": "2026-04-25",
            "status": "paid",
            "effective_amount": "5000000",
            "effective_amount_raw": "5000000",
            "effective_date": "2026-04-25",
            "trigger_type": "fixed_date",
            "trigger_description": "",
        },
        "company": {
            "name": "Acme Procurement Co.",
            "short_name": "AcmeProcure",
        },
        "actor": {
            "display_name": "Alice Buyer",
        },
        "today": {
            "iso": "2026-04-25",
            "yyyymmdd": "20260425",
            "yyyy_mm_dd_cn": "2026年04月25日",
        },
        "payment": {
            "narrative_short": "Annual Hardware",
        },
    }


def test_resolve_deterministic_po_number():
    context = _sample_context()
    assert svc.resolve_placeholder_deterministic("PO编号", context) == "PO-2026-0001"
    assert svc.resolve_placeholder_deterministic("采购订单号", context) == "PO-2026-0001"


def test_resolve_deterministic_contract_number():
    context = _sample_context()
    assert svc.resolve_placeholder_deterministic("合同编号", context) == "ACME20260425001"


def test_resolve_deterministic_payee_info():
    context = _sample_context()
    assert svc.resolve_placeholder_deterministic("收款单位名称", context) == "Foo Payee"
    assert svc.resolve_placeholder_deterministic("收款单位开户行", context) == "ICBC Shanghai"
    assert svc.resolve_placeholder_deterministic("银行账号", context) == "6222 0800 1234 5678"


def test_resolve_deterministic_returns_none_for_unknown():
    context = _sample_context()
    assert svc.resolve_placeholder_deterministic("随便什么字段", context) is None


def test_resolve_deterministic_real_world_finance_form_placeholders():
    """The exact placeholders that prod's 财务付款表 uses must all resolve
    deterministically when context is enriched with company / actor / today /
    payment narrative."""
    context = _sample_context()
    cases = {
        "付款方公司全名": "Acme Procurement Co.",
        "采购公司名的四字简称": "AcmeProcure",
        "收款方公司全称": "Foo Payee",
        "收款公司全名": "Foo Payee",
        "收款方银行开户行": "ICBC Shanghai",
        "收款方银行账号": "6222 0800 1234 5678",
        "付款金额": "5000000",
        "生成付款单据的用户全名": "Alice Buyer",
        "本单据生成日期": "2026-04-25",
    }
    for placeholder, expected in cases.items():
        actual = svc.resolve_placeholder_deterministic(placeholder, context)
        assert actual == expected, f"{placeholder} expected {expected!r} got {actual!r}"


def test_resolve_deterministic_payment_narrative_handles_long_descriptions():
    context = _sample_context()
    assert (
        svc.resolve_placeholder_deterministic("付款的极简概括，例如服务费、货款", context)
        == "Annual Hardware"
    )
    assert (
        svc.resolve_placeholder_deterministic("采购付款的性质简称（例如货款、服务费）", context)
        == "Annual Hardware"
    )


def test_enrich_computed_today_date_uses_today_not_schedule_date():
    context = _sample_context()
    result = svc._enrich_with_computed("生成日期YYYYMMDD", context, None)
    assert result == "20260425"
    result_cn = svc._enrich_with_computed("本单据生成日期YYYY年MM月DD日", context, None)
    assert result_cn == "2026年04月25日"


def test_enrich_computed_schedule_date_unaffected_by_today_logic():
    context = _sample_context()
    result = svc._enrich_with_computed("付款日期YYYYMMDD", context, None)
    assert result == "20260425"


def test_enrich_computed_handles_date_pattern():
    context = _sample_context()
    result = svc._enrich_with_computed("付款日期 YYYY年MM月DD日", context, None)
    assert result == "2026年04月25日"


def test_enrich_computed_handles_yyyymmdd():
    context = _sample_context()
    result = svc._enrich_with_computed("YYYYMMDD", context, None)
    assert result == "20260425"


def test_enrich_computed_handles_cn_upper_amount():
    context = _sample_context()
    result = svc._enrich_with_computed("本期付款金额(大写)", context, None)
    assert result == "伍佰万元整"


def test_enrich_computed_passes_through_existing_value():
    context = _sample_context()
    result = svc._enrich_with_computed("付款日期 YYYY年MM月DD日", context, "already-set")
    assert result == "already-set"


@pytest.mark.asyncio
async def test_resolve_all_falls_back_gracefully_without_llm(monkeypatch):
    async def _no_llm(*_args, **_kwargs):
        return {}

    monkeypatch.setattr(svc, "resolve_placeholders_with_llm", _no_llm)

    context = _sample_context()
    mapping = await svc.resolve_all_placeholders(
        db=SimpleNamespace(),
        placeholders=[
            "PO编号",
            "合同编号",
            "本期付款金额(大写)",
            "付款日期YYYYMMDD",
            "unknown_field",
        ],
        context=context,
    )
    assert mapping["PO编号"] == "PO-2026-0001"
    assert mapping["合同编号"] == "ACME20260425001"
    assert mapping["本期付款金额(大写)"] == "伍佰万元整"
    assert mapping["付款日期YYYYMMDD"] == "20260425"
    assert mapping["unknown_field"] == ""


def test_natural_language_classifier_detects_instruction_text():
    assert svc._looks_like_natural_language("请根据合同条款写一句开票抬头") is True
    assert svc._looks_like_natural_language("基于合同备注总结付款条件") is True
    assert svc._looks_like_natural_language("供应商，开户银行（建议）") is True
    assert svc._looks_like_natural_language("PO编号") is False
    assert svc._looks_like_natural_language("合同编号") is False
    assert svc._looks_like_natural_language("付款期次") is False


def test_sensitive_description_blocks_llm():
    assert svc._is_sensitive_description("银行账号") is True
    assert svc._is_sensitive_description("收款单位开户行") is True
    assert svc._is_sensitive_description("纳税人税号") is True
    assert svc._is_sensitive_description("供应商名称") is False


@pytest.mark.asyncio
async def test_resolve_all_routes_natural_language_to_llm(monkeypatch):
    seen: dict[str, list[str]] = {"placeholders": []}

    async def _llm(_db, placeholders, _context):
        seen["placeholders"] = list(placeholders)
        return {p: f"LLM:{p}" for p in placeholders}

    monkeypatch.setattr(svc, "resolve_placeholders_with_llm", _llm)

    context = _sample_context()
    nl_placeholder = "请根据合同重写为正式的开票抬头说明"
    mapping = await svc.resolve_all_placeholders(
        db=SimpleNamespace(),
        placeholders=["PO编号", nl_placeholder, "银行账号"],
        context=context,
    )

    assert nl_placeholder in seen["placeholders"]
    assert "PO编号" not in seen["placeholders"]
    assert "银行账号" not in seen["placeholders"]
    assert mapping[nl_placeholder] == f"LLM:{nl_placeholder}"
    assert mapping["PO编号"] == "PO-2026-0001"
    assert mapping["银行账号"] == "6222 0800 1234 5678"


@pytest.mark.asyncio
async def test_resolve_all_filename_placeholders_still_routed_to_llm(monkeypatch):
    """v0.9.17: filename placeholders no longer bypass the LLM. They are
    routed normally; the only filename-specific guarantee is that the final
    output is sanitized for filesystem safety by render_filename(), which is
    tested separately via test_render_filename_sanitizes_illegal_chars.
    """
    seen: list[str] = []

    async def _llm(_db, placeholders, _context):
        seen.extend(placeholders)
        return {p: f"LLM:{p}" for p in placeholders}

    monkeypatch.setattr(svc, "resolve_placeholders_with_llm", _llm)

    context = _sample_context()
    instruction = "请根据合同生成一段说明文字"
    mapping = await svc.resolve_all_placeholders(
        db=SimpleNamespace(),
        placeholders=[instruction, "PO编号"],
        context=context,
        filename_placeholders={instruction, "PO编号"},
    )

    assert instruction in seen
    assert mapping[instruction] == f"LLM:{instruction}"
    assert mapping["PO编号"] == "PO-2026-0001"


@pytest.mark.asyncio
async def test_resolve_all_falls_back_when_llm_returns_empty(monkeypatch):
    async def _llm(_db, _placeholders, _context):
        return {}

    monkeypatch.setattr(svc, "resolve_placeholders_with_llm", _llm)

    context = _sample_context()
    nl_placeholder = "请根据合同重写为正式的开票抬头说明"
    mapping = await svc.resolve_all_placeholders(
        db=SimpleNamespace(),
        placeholders=[nl_placeholder],
        context=context,
    )

    assert mapping[nl_placeholder] == ""


@pytest.mark.asyncio
async def test_resolve_all_computed_overrides_llm_for_dates_and_upper_amount(monkeypatch):
    async def _llm(_db, placeholders, _context):
        return dict.fromkeys(placeholders, "WRONG")

    monkeypatch.setattr(svc, "resolve_placeholders_with_llm", _llm)

    context = _sample_context()
    mapping = await svc.resolve_all_placeholders(
        db=SimpleNamespace(),
        placeholders=["付款日期YYYYMMDD", "本期付款金额(大写)"],
        context=context,
    )

    assert mapping["付款日期YYYYMMDD"] == "20260425"
    assert mapping["本期付款金额(大写)"] == "伍佰万元整"


@pytest.mark.asyncio
async def test_generate_payment_document_uses_single_linked_contract_for_po_schedule(monkeypatch):
    po = SimpleNamespace(
        id=uuid4(),
        supplier_id=uuid4(),
        company_id=None,
        po_number="PO-1",
        currency="CNY",
        total_amount="100",
        status="confirmed",
    )
    contract = SimpleNamespace(
        id=uuid4(),
        po=po,
        supplier=SimpleNamespace(
            id=po.supplier_id,
            name="Supplier",
            code="SUP",
            tax_number="",
            contact_name="",
            contact_phone="",
            contact_email="",
            payee_name="Supplier",
            payee_bank="Bank",
            payee_bank_account="123",
        ),
        contract_number="CT-1",
        title="Contract",
        total_amount="100",
        currency="CNY",
        signed_date=None,
        effective_date=None,
        expiry_date=None,
        status="active",
    )
    schedule = SimpleNamespace(
        id=uuid4(),
        contract=None,
        po=po,
        installment_no=1,
        label="First",
        planned_amount=Decimal("50"),
        planned_date=None,
        bill_number=None,
        billing_period=None,
        confirmed_amount=None,
        actual_amount=None,
        actual_date=None,
        status="planned",
        trigger_type="fixed_date",
        trigger_description=None,
    )
    template_doc = SimpleNamespace(
        storage_key="dummy.docx",
        original_filename="payment-template.docx",
    )
    template = SimpleNamespace(
        code="finance_payment_form",
        is_enabled=True,
        template_document=template_doc,
        filename_template="Form_[PO编号]",
    )

    async def _execute(_stmt):
        call_index = _execute.calls
        _execute.calls += 1
        if call_index == 0:
            return _ExecResult(scalar_one_or_none=template)
        if call_index == 1:
            return _ExecResult(scalar_one_or_none=schedule)
        if call_index == 2:
            return _ExecResult(scalars=[contract.id])
        if call_index == 3:
            return _ExecResult(scalar_one_or_none=contract)
        if call_index == 4:
            return _ExecResult(scalar_one_or_none=contract.supplier)
        raise AssertionError(f"unexpected execute call {call_index}")

    _execute.calls = 0
    db = SimpleNamespace(execute=_execute)

    monkeypatch.setattr(svc, "_read_document_bytes", lambda _doc: b"dummy")
    monkeypatch.setattr(svc, "extract_placeholders", lambda *_args, **_kwargs: ["PO编号"])

    async def _resolve_all_placeholders(*_args, **_kwargs):
        return {"PO编号": "PO-1"}

    monkeypatch.setattr(svc, "resolve_all_placeholders", _resolve_all_placeholders)
    monkeypatch.setattr(svc, "substitute_docx", lambda _content, _mapping: b"generated")

    payload, filename = await svc.generate_payment_document(db, "finance_payment_form", schedule.id)

    assert payload == b"generated"
    assert filename == "Form_PO-1.docx"


@pytest.mark.asyncio
async def test_generate_payment_document_rejects_ambiguous_multiple_linked_contracts(monkeypatch):
    po = SimpleNamespace(
        id=uuid4(),
        supplier_id=uuid4(),
        company_id=None,
        po_number="PO-1",
        currency="CNY",
        total_amount="100",
        status="confirmed",
    )
    schedule = SimpleNamespace(
        id=uuid4(),
        contract=None,
        po=po,
        installment_no=1,
        label="First",
        planned_amount=Decimal("50"),
        planned_date=None,
        bill_number=None,
        billing_period=None,
        confirmed_amount=None,
        actual_amount=None,
        actual_date=None,
        status="planned",
        trigger_type="fixed_date",
        trigger_description=None,
    )
    template = SimpleNamespace(
        code="finance_payment_form",
        is_enabled=True,
        template_document=SimpleNamespace(
            storage_key="dummy.docx",
            original_filename="payment-template.docx",
        ),
        filename_template="Form_[PO编号]",
    )

    async def _execute(_stmt):
        call_index = _execute.calls
        _execute.calls += 1
        if call_index == 0:
            return _ExecResult(scalar_one_or_none=template)
        if call_index == 1:
            return _ExecResult(scalar_one_or_none=schedule)
        if call_index == 2:
            return _ExecResult(scalars=[uuid4(), uuid4()])
        raise AssertionError(f"unexpected execute call {call_index}")

    _execute.calls = 0
    db = SimpleNamespace(execute=_execute)

    monkeypatch.setattr(svc, "_read_document_bytes", lambda _doc: b"dummy")

    with pytest.raises(Exception) as exc:
        await svc.generate_payment_document(db, "finance_payment_form", schedule.id)

    assert getattr(exc.value, "detail", None) == "template.contract_required_for_generation"


@pytest.mark.asyncio
async def test_generate_payment_document_returns_xlsx_when_template_is_xlsx(monkeypatch):
    po = SimpleNamespace(
        id=uuid4(),
        supplier_id=uuid4(),
        company_id=None,
        po_number="PO-1",
        currency="CNY",
        total_amount="100",
        status="confirmed",
    )
    contract = SimpleNamespace(
        id=uuid4(),
        po=po,
        supplier=SimpleNamespace(
            id=po.supplier_id,
            name="Supplier",
            code="SUP",
            tax_number="",
            contact_name="",
            contact_phone="",
            contact_email="",
            payee_name="Supplier",
            payee_bank="Bank",
            payee_bank_account="123",
        ),
        contract_number="CT-1",
        title="Contract",
        total_amount="100",
        currency="CNY",
        signed_date=None,
        effective_date=None,
        expiry_date=None,
        status="active",
    )
    schedule = SimpleNamespace(
        id=uuid4(),
        contract=contract,
        po=None,
        installment_no=1,
        label="First",
        planned_amount=Decimal("50"),
        planned_date=None,
        bill_number=None,
        billing_period=None,
        confirmed_amount=None,
        actual_amount=None,
        actual_date=None,
        status="planned",
        trigger_type="fixed_date",
        trigger_description=None,
    )
    template = SimpleNamespace(
        code="finance_payment_form",
        is_enabled=True,
        template_document=SimpleNamespace(
            storage_key="dummy.xlsx",
            original_filename="payment-template.xlsx",
        ),
        filename_template="Form_[PO编号]",
    )

    async def _execute(_stmt):
        call_index = _execute.calls
        _execute.calls += 1
        if call_index == 0:
            return _ExecResult(scalar_one_or_none=template)
        if call_index == 1:
            return _ExecResult(scalar_one_or_none=schedule)
        raise AssertionError(f"unexpected execute call {call_index}")

    _execute.calls = 0
    db = SimpleNamespace(execute=_execute)

    monkeypatch.setattr(svc, "_read_document_bytes", lambda _doc: b"dummy")
    monkeypatch.setattr(svc, "extract_placeholders", lambda *_args, **_kwargs: ["PO编号"])

    async def _resolve_all_placeholders(*_args, **_kwargs):
        return {"PO编号": "PO-1"}

    monkeypatch.setattr(svc, "resolve_all_placeholders", _resolve_all_placeholders)
    monkeypatch.setattr(svc, "substitute_xlsx", lambda _content, _mapping: b"generated-xlsx")

    payload, filename = await svc.generate_payment_document(db, "finance_payment_form", schedule.id)

    assert payload == b"generated-xlsx"
    assert filename == "Form_PO-1.xlsx"


# ---------------------------------------------------------------------------
# Company abbreviation: it is deliberately maintained data, never a name slice.
# ---------------------------------------------------------------------------


def _company(name_zh, short_name=None, name_en=None):
    return SimpleNamespace(name_zh=name_zh, name_en=name_en, short_name=short_name)


def _company_context(company, *, confirmed_amount=None, actual_amount=None):
    supplier = SimpleNamespace(
        name="某供应商",
        code="SUP-1",
        tax_number=None,
        contact_name=None,
        contact_phone=None,
        contact_email=None,
        payee_name="某供应商有限公司",
        payee_bank="中国工商银行上海分行",
        payee_bank_account="6222 0000 1111 2222",
    )
    schedule = SimpleNamespace(
        installment_no=1,
        label="货款",
        planned_amount=Decimal("1000"),
        planned_date=None,
        bill_number=None,
        billing_period=None,
        confirmed_amount=confirmed_amount,
        actual_amount=actual_amount,
        actual_date=None,
        status="planned",
        trigger_type="fixed_date",
        trigger_description=None,
    )
    po = SimpleNamespace(
        po_number="PO-2026-0001",
        currency="CNY",
        total_amount=Decimal("1000"),
        status="approved",
    )
    contract = SimpleNamespace(
        contract_number="HT-2026-001",
        title="年度框架合同",
        total_amount=Decimal("1000"),
        currency="CNY",
        signed_date=None,
        effective_date=None,
        expiry_date=None,
        status="signed",
    )
    return svc.build_context(po, contract, supplier, schedule, company=company)


@pytest.mark.parametrize(
    ("confirmed_amount", "actual_amount", "expected"),
    [
        (None, None, "1000"),
        (Decimal("950"), None, "950"),
        (Decimal("950"), Decimal("900"), "900"),
    ],
)
def test_build_context_amount_is_actual_then_confirmed_then_planned(
    confirmed_amount, actual_amount, expected
):
    context = _company_context(
        _company("觅采演示公司"), confirmed_amount=confirmed_amount, actual_amount=actual_amount
    )

    assert context["schedule"]["effective_amount_raw"] == expected


def test_build_context_prefers_the_configured_short_name():
    context = _company_context(_company("上海佳期数据科技有限公司", short_name="佳期数据"))

    assert context["company"]["name"] == "上海佳期数据科技有限公司"
    assert context["company"]["short_name"] == "佳期数据"


def test_build_context_falls_back_to_full_name_instead_of_a_prefix_slice():
    """Regression: the first four characters of both 上海佳期 entities are identical."""
    context = _company_context(_company("上海佳期私募基金管理有限公司"))

    assert context["company"]["short_name"] == "上海佳期私募基金管理有限公司"
    assert context["company"]["short_name"] != "上海佳期"


def test_build_context_treats_blank_short_name_as_unset():
    context = _company_context(_company("觅采演示公司", short_name=""))

    assert context["company"]["short_name"] == "觅采演示公司"


def test_build_context_falls_back_to_name_en_when_name_zh_is_empty():
    context = _company_context(_company("", name_en="Seven Research LLC"))

    assert context["company"]["name"] == "Seven Research LLC"
    assert context["company"]["short_name"] == "Seven Research LLC"


def test_short_name_placeholder_never_truncates_an_english_name():
    context = _company_context(_company("JQ Investments (HK) Limited"))

    resolved = svc.resolve_placeholder_deterministic("采购公司名的四字简称", context)

    assert resolved == "JQ Investments (HK) Limited"


def test_short_name_placeholder_uses_the_configured_abbreviation():
    context = _company_context(_company("上海佳期数据科技有限公司", short_name="佳期数据"))

    assert svc.resolve_placeholder_deterministic("采购公司名的四字简称", context) == "佳期数据"
    assert svc.resolve_placeholder_deterministic("付款方公司简称", context) == "佳期数据"


def test_full_name_placeholder_is_unaffected_by_the_short_name():
    context = _company_context(_company("上海佳期数据科技有限公司", short_name="佳期数据"))

    assert (
        svc.resolve_placeholder_deterministic("付款方公司全名", context)
        == "上海佳期数据科技有限公司"
    )
    assert (
        svc.resolve_placeholder_deterministic("采购公司全称", context) == "上海佳期数据科技有限公司"
    )


def test_two_jiaqi_payers_produce_distinguishable_filenames():
    """The reported bug: both 上海佳期 entities produced the same leading token."""
    template = (
        "[采购公司名的四字简称]_[收款公司全名]_[采购付款的性质简称（例如货款、服务费）]_[合同编号]"
    )
    placeholders = svc.extract_placeholders(None, template)

    filenames = set()
    for name_zh in ("上海佳期私募基金管理有限公司", "上海佳期数据科技有限公司"):
        context = _company_context(_company(name_zh))
        mapping = {
            placeholder: svc.resolve_placeholder_deterministic(placeholder, context) or ""
            for placeholder in placeholders
        }
        filenames.add(svc.render_filename(template, mapping))

    assert filenames == {
        "上海佳期私募基金管理有限公司_某供应商有限公司_货款_HT-2026-001",
        "上海佳期数据科技有限公司_某供应商有限公司_货款_HT-2026-001",
    }


def test_two_jiaqi_payers_still_require_distinct_short_names_when_configured():
    """A deliberate abbreviation stays in charge — and remains the operator's choice."""
    context = _company_context(_company("上海佳期数据科技有限公司", short_name="上海佳期"))

    assert svc.resolve_placeholder_deterministic("采购公司名的四字简称", context) == "上海佳期"


# ── RFQ quotation sheet ──────────────────────────────────────────────────────
# The bundled template carries five line rows and totals written for them. An RFQ
# with more lines has to grow, and the totals must follow.


def _render_quotation(line_count: int):
    import io
    from datetime import date, datetime
    from pathlib import Path
    from types import SimpleNamespace

    from openpyxl import load_workbook

    from app.services.document_templates import (
        build_rfq_context,
        rfq_line_entries,
        substitute_xlsx,
    )

    rfq = SimpleNamespace(
        rfq_number="RFQ-TEST-1",
        created_at=datetime(2026, 10, 21, 9, 0),
        deadline=date(2026, 11, 5),
        items=[
            SimpleNamespace(item_name=f"物料{i}", specification=f"规格{i}", qty=i, uom="台")
            for i in range(1, line_count + 1)
        ],
    )
    pr = SimpleNamespace(pr_number="PR-TEST-1", currency="CNY", delivery_address="上海")
    company = SimpleNamespace(name_zh="测试主体", name_en="")

    lines = rfq_line_entries(rfq)
    content = substitute_xlsx(
        Path("app/templates/rfq_quotation.xlsx").read_bytes(),
        build_rfq_context(rfq, company, pr),
        repeat_provider=lambda anchor: lines if anchor == "line_no" else None,
    )
    return load_workbook(io.BytesIO(content))["RFQ询价单"]


def test_quotation_grows_for_a_long_rfq():
    sheet = _render_quotation(7)

    assert sheet["B8"].value == "物料1"
    assert sheet["B14"].value == "物料7"
    totals = [
        c.value
        for row in sheet.iter_rows()
        for c in row
        if isinstance(c.value, str) and c.value.startswith("=SUM(")
    ]
    assert totals == ["=SUM(J8:J14)"]


def test_quotation_keeps_blank_rows_and_totals_cover_them():
    """A short RFQ still leaves the supplier room to quote extra items."""
    sheet = _render_quotation(3)

    assert sheet["B10"].value == "物料3"
    assert sheet["B11"].value in (None, "")
    totals = [
        c.value
        for row in sheet.iter_rows()
        for c in row
        if isinstance(c.value, str) and c.value.startswith("=SUM(")
    ]
    assert totals == ["=SUM(J8:J12)"]


def test_quotation_fills_the_header():
    sheet = _render_quotation(2)

    assert sheet["B3"].value == "测试主体"
    assert sheet["E3"].value == "RFQ-TEST-1"
    assert sheet["B5"].value == "上海"


# ── document access ──────────────────────────────────────────────────────────
# Document.is_private was written on upload and never read, so any signed-in user
# could read any file whose id they knew.


def _document(*, uploaded_by, private: bool = True):
    from app.db import new_uuid
    from app.models import Document

    return Document(
        id=new_uuid(),
        storage_key=f"documents/{new_uuid()}",
        original_filename="scan.pdf",
        content_type="application/pdf",
        file_size=10,
        content_hash="0" * 64,
        doc_category="invoice",
        is_private=private,
        uploaded_by_id=uploaded_by,
    )


def test_uploader_can_read_their_own_private_document():
    from types import SimpleNamespace

    from app.services.documents import ensure_document_access

    user_id = __import__("app.db", fromlist=["new_uuid"]).new_uuid()
    doc = _document(uploaded_by=user_id)

    ensure_document_access(doc, SimpleNamespace(id=user_id, role="requester"))


def test_another_requester_cannot_read_a_private_document():
    from types import SimpleNamespace

    import pytest
    from fastapi import HTTPException

    from app.db import new_uuid
    from app.services.documents import ensure_document_access

    doc = _document(uploaded_by=new_uuid())

    with pytest.raises(HTTPException) as exc:
        ensure_document_access(doc, SimpleNamespace(id=new_uuid(), role="requester"))
    assert exc.value.status_code == 403


def test_procurement_roles_can_read_other_peoples_documents():
    from types import SimpleNamespace

    from app.db import new_uuid
    from app.services.documents import ensure_document_access

    doc = _document(uploaded_by=new_uuid())

    for role in ("admin", "it_buyer", "procurement_mgr", "finance_auditor"):
        ensure_document_access(doc, SimpleNamespace(id=new_uuid(), role=role))


def test_shared_documents_are_open_to_everyone():
    from types import SimpleNamespace

    from app.db import new_uuid
    from app.services.documents import ensure_document_access

    doc = _document(uploaded_by=new_uuid(), private=False)

    ensure_document_access(doc, SimpleNamespace(id=new_uuid(), role="requester"))


# ── placeholder syntax ───────────────────────────────────────────────────────
# The template language is square brackets ([number]). A hardcoded "{{number}}" was
# shipped once and produced a file literally named "{{number}}-询价单.xlsx".


def test_render_filename_substitutes_square_bracket_placeholders():
    from app.services.document_templates import render_filename

    assert render_filename("[number]-询价单.xlsx", {"number": "RFQ-2026-0003"}) == (
        "RFQ-2026-0003-询价单.xlsx"
    )


def test_render_filename_leaves_braces_untouched():
    """Guard against reintroducing the wrong syntax: braces are not placeholders."""
    from app.services.document_templates import render_filename

    assert render_filename("{{number}}-x.xlsx", {"number": "RFQ-1"}) == "{{number}}-x.xlsx"


def test_the_quotation_filename_has_no_placeholders_left():
    """The generated name must not contain the raw marker."""
    import inspect

    from app.services import document_templates

    source = inspect.getsource(document_templates.generate_rfq_quotation)
    assert "{{" not in source, "generate_rfq_quotation still uses double-brace syntax"
