from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models import (
    Company,
    Contract,
    ContractDocument,
    CostCenter,
    Document,
    FeishuPaymentApproval,
    FeishuPaymentStage,
    InvoiceLine,
    PaymentRecord,
    PaymentSchedule,
    PaymentStatus,
    POItem,
    PurchaseOrder,
    PurchaseRequisition,
    ScheduleItemStatus,
    Supplier,
    SystemParameter,
    User,
    new_uuid,
)
from app.services.feishu import payment_approval as svc
from app.services.feishu.client import FeishuError, _is_trusted_feishu_url

SAMPLE_APPROVAL_CODE = "TEST-APPROVAL-CODE-001"

SAMPLE_DEFINITION_DATA = {
    "approval_name": "付款申请",
    "status": "ACTIVE",
    "form": json.dumps(
        [
            {"id": svc.WIDGET_REASON, "name": "采购事由", "type": "textarea", "required": True},
            {"id": svc.WIDGET_DEADLINE, "name": "付款期限", "type": "date", "required": True},
            {
                "id": svc.WIDGET_DETAILS,
                "name": "费用明细",
                "type": "fieldList",
                "required": True,
                "children": [
                    {
                        "id": svc.WIDGET_DOMESTIC,
                        "name": "国内/国外采购",
                        "type": "radioV2",
                        "option": [
                            {"value": "opt-dom", "text": "国内采购"},
                            {"value": "opt-for", "text": "国外采购"},
                        ],
                    },
                    {"id": svc.WIDGET_PROJECT, "name": "项目名称", "type": "input"},
                    {
                        "id": svc.WIDGET_FEE_ATTR,
                        "name": "费用归属",
                        "type": "radioV2",
                        "option": [
                            {"value": "opt-nonrd", "text": "非研发"},
                            {"value": "opt-rd", "text": "研发"},
                        ],
                    },
                    {
                        "id": svc.WIDGET_ENTITY,
                        "name": "合同主体",
                        "type": "radioV2",
                        "option": [
                            {"value": "opt-acme-a", "text": "示例私募基金管理有限公司"},
                            {"value": "opt-acme-b", "text": "示例数据科技有限公司"},
                            {"value": "opt-acme-c", "text": "示例深研科技有限公司"},
                        ],
                    },
                    {"id": svc.WIDGET_CONTRACT_NO, "name": "合同编号", "type": "input"},
                    {
                        "id": svc.WIDGET_AMOUNT,
                        "name": "金额",
                        "type": "amount",
                        "option": {"currencyRange": ["CNY", "USD", "HKD"]},
                    },
                    {"id": svc.WIDGET_PAYEE, "name": "收款单位", "type": "input"},
                    {"id": svc.WIDGET_BANK, "name": "开户行", "type": "input"},
                    {"id": svc.WIDGET_ACCOUNT, "name": "账号", "type": "input"},
                    {"id": svc.WIDGET_SWIFT, "name": "SWIFT", "type": "input"},
                    {"id": svc.WIDGET_ROUTING, "name": "routing number", "type": "input"},
                    {"id": svc.WIDGET_ADDRESS, "name": "Address", "type": "input"},
                    {"id": svc.WIDGET_NOTES, "name": "备注", "type": "input"},
                    {
                        "id": svc.WIDGET_HAS_INVOICE,
                        "name": "本次提交是否包含发票",
                        "type": "radioV2",
                        "option": [
                            {"value": "opt-inv-yes", "text": "包含"},
                            {"value": "opt-inv-no", "text": "不包含，付款后再补充"},
                        ],
                    },
                    {"id": svc.WIDGET_PAYMENT_FORM, "name": "付款申请表", "type": "attachmentV2"},
                    {"id": svc.WIDGET_CONTRACT_FILES, "name": "合同", "type": "attachmentV2"},
                    {"id": svc.WIDGET_INVOICE_FILES, "name": "发票", "type": "attachmentV2"},
                    {"id": svc.WIDGET_OTHER_FILES, "name": "其他附件", "type": "attachmentV2"},
                ],
            },
        ],
        ensure_ascii=False,
    ),
    "node_list": [
        {
            "node_id": "node_team",
            "name": "团队复核",
            "node_type": "AND",
            "need_approver": True,
            "approver_chosen_multi": True,
            "approver_chosen_range": [
                {"approver_range_ids": ["ou_team_1", "ou_team_2"], "approver_range_type": 2}
            ],
        },
        {
            "node_id": "node_mgmt",
            "name": "管理审批",
            "node_type": "AND",
            "need_approver": True,
            "approver_chosen_multi": True,
            "approver_chosen_range": [
                {"approver_range_ids": ["ou_mgmt_1"], "approver_range_type": 2}
            ],
        },
        {
            "node_id": "8832e68108f554fe492b8f1d7b0abc7c",
            "name": "办理付款并上传回单",
            "node_type": "OR",
            "need_approver": False,
        },
    ],
    "viewers": [
        {"id": "ou_team_1", "type": "USER", "user_id": "u_team_1"},
        {"id": "ou_mgmt_1", "type": "USER", "user_id": "u_mgmt_1"},
    ],
}


def test_trusted_feishu_download_url_filter():
    assert _is_trusted_feishu_url("https://p6-approval-sign.feishucdn.com/foo/bar.jpg") is True
    assert _is_trusted_feishu_url("https://lf6-approval-sign.feishucdn.com/a.pdf") is True
    assert _is_trusted_feishu_url("http://p6-approval-sign.feishucdn.com/a.jpg") is False
    assert _is_trusted_feishu_url("https://evil.example.com/feishucdn.com/a.jpg") is False
    assert _is_trusted_feishu_url("https://169.254.169.254/latest/meta-data") is False


def test_parse_definition_and_build_form_payload():
    parsed = svc.parse_approval_definition(SAMPLE_APPROVAL_CODE, SAMPLE_DEFINITION_DATA)
    assert parsed.approval_name == "付款申请"
    assert parsed.domestic_options["国内采购"] == "opt-dom"
    assert parsed.entity_options["示例私募基金管理有限公司"] == "opt-acme-a"
    assert parsed.has_invoice_options["包含"] == "opt-inv-yes"
    assert len(parsed.selectable_nodes) == 2
    assert parsed.viewer_open_to_user_id["ou_team_1"] == "u_team_1"

    payload = svc.build_feishu_form_payload(
        parsed,
        reason="PR-2026-0099：测试付款",
        payment_deadline=date(2026, 12, 10),
        rows=[
            {
                "is_foreign": False,
                "project_name": "GPU 采购",
                "fee_attribution": "rd",
                "contract_entity": "示例私募基金管理有限公司",
                "contract_number": "ACME2026001",
                "amount": Decimal("100000.50"),
                "currency": "CNY",
                "payee_name": "测试供应商",
                "payee_bank": "招商银行",
                "payee_bank_account": "12345678",
                "has_invoice": True,
                "payment_form_file_codes": ["fc_xlsx"],
                "contract_file_codes": ["fc_contract"],
                "invoice_file_codes": ["fc_inv"],
                "other_file_codes": [],
            },
            {
                "is_foreign": True,
                "project_name": "Overseas Hosting",
                "fee_attribution": "non_rd",
                "contract_entity": "示例数据科技有限公司",
                "contract_number": "",
                "amount": Decimal("5000"),
                "currency": "USD",
                "swift": "HBUKGB4B",
                "address": "London",
                "has_invoice": False,
                "payment_form_file_codes": ["fc_xlsx_2"],
                "contract_file_codes": ["fc_contract_2"],
                "invoice_file_codes": [],
                "other_file_codes": ["fc_other"],
            },
        ],
    )
    assert payload[0]["id"] == svc.WIDGET_REASON
    assert payload[1]["value"] == "2026-12-10T00:00:00+08:00"
    assert payload[2]["type"] == "fieldList"
    rows = payload[2]["value"]
    assert len(rows) == 2
    row0 = {w["id"]: w for w in rows[0]}
    assert row0[svc.WIDGET_DOMESTIC]["value"] == "opt-dom"
    assert row0[svc.WIDGET_FEE_ATTR]["value"] == "opt-rd"
    assert row0[svc.WIDGET_AMOUNT]["currency"] == "CNY"
    assert row0[svc.WIDGET_AMOUNT]["value"] == 100000.5
    assert row0[svc.WIDGET_INVOICE_FILES]["value"] == ["fc_inv"]

    row1 = {w["id"]: w for w in rows[1]}
    assert row1[svc.WIDGET_DOMESTIC]["value"] == "opt-for"
    assert row1[svc.WIDGET_SWIFT]["value"] == "HBUKGB4B"
    assert svc.WIDGET_INVOICE_FILES not in row1
    assert row1[svc.WIDGET_OTHER_FILES]["value"] == ["fc_other"]


def test_derive_stage_paid_while_pending_supplemental_invoice():
    """Postpaid payment: finance paid & uploaded receipt, instance still PENDING at 补交发票."""
    inst = {
        "status": "PENDING",
        "task_list": [
            {
                "node_id": "node_team",
                "node_name": "团队复核",
                "status": "APPROVED",
                "start_time": "1000",
            },
            {
                "node_id": "node_mgmt",
                "node_name": "管理审批",
                "status": "APPROVED",
                "start_time": "2000",
            },
            {
                "node_id": "23eee53a",
                "node_name": "提交纸质材料",
                "status": "APPROVED",
                "start_time": "3000",
            },
            {
                "node_id": "3457bfcd",
                "node_name": "财务复核",
                "status": "APPROVED",
                "start_time": "4000",
            },
            {
                "node_id": "8832e68108f554fe492b8f1d7b0abc7c",
                "node_name": "办理付款并上传回单",
                "status": "APPROVED",
                "start_time": "5000",
                "end_time": "1764000000000",
            },
            {
                "node_id": "a2515a54f179d40f11247e8fac85cc6f",
                "node_name": "补交发票",
                "status": "PENDING",
                "start_time": "6000",
            },
        ],
    }
    stage, node, is_paid, paid_at, completed_at = svc._derive_stage_from_instance(inst)
    assert stage == FeishuPaymentStage.PAID_PENDING_INVOICE.value
    assert node == "补交发票"
    assert is_paid is True
    assert paid_at is not None
    assert completed_at is None


def test_derive_stage_intermediate_and_terminal_states():
    # Waiting paper
    stage, node, is_paid, _, _ = svc._derive_stage_from_instance(
        {
            "status": "PENDING",
            "task_list": [
                {
                    "node_id": "23eee53a",
                    "node_name": "提交纸质材料",
                    "status": "PENDING",
                    "start_time": "1",
                }
            ],
        }
    )
    assert stage == FeishuPaymentStage.WAITING_PAPER.value
    assert node == "提交纸质材料"
    assert is_paid is False

    # Rejected
    stage, _, is_paid, _, _ = svc._derive_stage_from_instance(
        {"status": "REJECTED", "task_list": []}
    )
    assert stage == FeishuPaymentStage.REJECTED.value
    assert is_paid is False

    # Approved (completed)
    stage, _, is_paid, paid_at, completed_at = svc._derive_stage_from_instance(
        {
            "status": "APPROVED",
            "end_time": "1764000100000",
            "task_list": [
                {
                    "node_id": "8832e68108f554fe492b8f1d7b0abc7c",
                    "node_name": "办理付款并上传回单",
                    "status": "APPROVED",
                    "start_time": "5000",
                    "end_time": "1764000000000",
                }
            ],
        }
    )
    assert stage == FeishuPaymentStage.COMPLETED.value
    assert is_paid is True
    assert paid_at is not None
    assert completed_at is not None


async def _seed_feishu_params(db) -> None:
    params = [
        ("auth.feishu.enabled", True, "bool"),
        ("auth.feishu.payment_workflow", True, "bool"),
        ("auth.feishu.approval_code", SAMPLE_APPROVAL_CODE, "string"),
        ("auth.feishu.app_id", "cli_test", "string"),
        ("auth.feishu.app_secret", "sec_test", "secret"),
        ("feishu.payment_approver_labels", {"ou_mgmt_1": "管理层"}, "json"),
        ("feishu.payment_default_mgmt_approvers", ["ou_mgmt_1"], "json"),
    ]
    for key, val, dtype in params:
        existing = (
            await db.execute(select(SystemParameter).where(SystemParameter.key == key))
        ).scalar_one_or_none()
        if existing:
            existing.value = val
        else:
            db.add(
                SystemParameter(
                    id=new_uuid(),
                    key=key,
                    category="feishu",
                    value=val,
                    data_type=dtype,
                    default_value=val,
                    description_zh=key,
                    description_en=key,
                )
            )
    await db.flush()
    from app.services.system_params import system_params

    system_params._cache.clear()


async def _seed_contract_schedule_graph(db, *, buyer: User):
    company = Company(
        id=new_uuid(),
        code=f"ACME-{str(new_uuid())[:4]}",
        name_zh="示例私募基金管理有限公司",
        name_en="Acme Fund Co.",
        short_name="示例私募",
    )
    cc = CostCenter(
        id=new_uuid(),
        code=f"CC-HPC-{str(new_uuid())[:4]}",
        label_zh="研发（HPC）",
        label_en="HPC",
        sort_order=1,
    )
    supplier = Supplier(
        id=new_uuid(),
        code=f"SUP-{str(new_uuid())[:6]}",
        name="融核科技",
        payee_name="融核（上海）科技有限公司",
        payee_bank="招商银行上海支行",
        payee_bank_account="121900001111",
        default_invoice_timing="postpaid",
    )
    db.add_all([company, cc, supplier])
    await db.flush()

    pr = PurchaseRequisition(
        id=new_uuid(),
        pr_number=f"PR-2026-{str(new_uuid())[:4]}",
        title="补充 16 台 GPU 计算节点",
        requester_id=buyer.id,
        department_id=buyer.department_id,
        company_id=company.id,
        cost_center_id=cc.id,
        currency="CNY",
    )
    db.add(pr)
    await db.flush()

    po = PurchaseOrder(
        id=new_uuid(),
        po_number=f"PO-2026-{str(new_uuid())[:4]}",
        pr_id=pr.id,
        supplier_id=supplier.id,
        created_by_id=buyer.id,
        company_id=company.id,
        currency="CNY",
        total_amount=Decimal("1000000"),
        amount_paid=Decimal("0"),
    )
    db.add(po)
    await db.flush()

    contract = Contract(
        id=new_uuid(),
        contract_number=f"ACME-{str(new_uuid())[:6]}",
        po_id=po.id,
        supplier_id=supplier.id,
        company_id=company.id,
        title="GPU 销售合同",
        currency="CNY",
        total_amount=Decimal("1000000"),
    )
    db.add(contract)
    await db.flush()

    schedule = PaymentSchedule(
        id=new_uuid(),
        contract_id=contract.id,
        installment_no=1,
        label="预付款",
        planned_amount=Decimal("300000"),
        planned_date=date(2026, 12, 5),
        status=ScheduleItemStatus.PLANNED.value,
    )
    contract_doc = Document(
        id=new_uuid(),
        storage_key="aa/fake.pdf",
        storage_backend="local",
        original_filename="signed_contract.pdf",
        content_type="application/pdf",
        file_size=123,
        content_hash=f"hash-{new_uuid()}",
        doc_category="contract",
        uploaded_by_id=buyer.id,
    )
    db.add_all([schedule, contract_doc])
    await db.flush()
    db.add(
        ContractDocument(
            contract_id=contract.id,
            document_id=contract_doc.id,
            role="scan",
        )
    )
    await db.flush()
    return company, pr, po, contract, schedule, contract_doc


@pytest.mark.asyncio
async def test_draft_submit_sync_and_idempotency(seeded_db_session, tmp_path, monkeypatch):
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)

    buyer = (await db.execute(select(User).where(User.username == "admin"))).scalar_one()
    buyer.feishu_user_id = "u_buyer_01"
    await db.flush()

    _company, _pr, po, contract, schedule, contract_doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )

    monkeypatch.setattr("app.services.documents._media_root", lambda: tmp_path)

    fake_client = AsyncMock()
    fake_client._request.side_effect = FeishuError("no contact scope", code=99991672)
    fake_client.get_approval_definition.return_value = {"code": 0, "data": SAMPLE_DEFINITION_DATA}
    fake_client.upload_approval_file.return_value = {"code": "FILE_CODE_123", "url": "https://x"}
    fake_client.create_approval_instance.return_value = {
        "code": 0,
        "data": {"instance_code": "INST-TEST-001"},
    }
    fake_client.get_approval_instance.return_value = {
        "code": 0,
        "data": {
            "serial_number": "202612030001",
            "status": "PENDING",
            "task_list": [
                {
                    "node_id": "node_team",
                    "node_name": "团队复核",
                    "status": "PENDING",
                    "start_time": "1000",
                }
            ],
            "timeline": [],
        },
    }
    fake_client.download_file.return_value = (b"\xff\xd8\xff\xe0fakejpg", "image/jpeg")
    fake_client.close.return_value = None

    with (
        patch("app.services.feishu.payment_approval.FeishuClient", return_value=fake_client),
        patch(
            "app.services.feishu.payment_approval.generate_payment_document",
            new=AsyncMock(return_value=(b"fake-xlsx", "pay_form.xlsx")),
        ),
        patch(
            "app.services.documents.read_document_bytes",
            new=AsyncMock(return_value=b"%PDF-1.4 fake"),
        ),
    ):
        draft = await svc.prepare_payment_approval_draft(db, buyer, [schedule.id])
        assert len(draft["items"]) == 1
        d0 = draft["items"][0]
        assert d0["fee_attribution"] == "rd"  # inferred from CC-HPC
        assert d0["entity_supported"] is True
        assert d0["contract_number"] == contract.contract_number
        assert d0["default_contract_document_ids"] == [str(contract_doc.id)]

        approval = await svc.submit_payment_approval(
            db,
            buyer,
            reason=draft["reason"],
            payment_deadline=date(2026, 12, 5),
            node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
            items=[
                {
                    "schedule_id": str(schedule.id),
                    "is_foreign": False,
                    "project_name": d0["project_name"],
                    "fee_attribution": "rd",
                    "contract_entity": d0["contract_entity"],
                    "contract_number": d0["contract_number"],
                    "amount": d0["amount"],
                    "currency": "CNY",
                    "payee_name": d0["payee_name"],
                    "payee_bank": d0["payee_bank"],
                    "payee_bank_account": d0["payee_bank_account"],
                    "has_invoice": False,
                    "auto_generate_payment_form": True,
                    "contract_document_ids": [str(contract_doc.id)],
                }
            ],
        )
        assert approval.instance_code == "INST-TEST-001"
        assert approval.serial_number == "202612030001"
        assert approval.business_stage == FeishuPaymentStage.IN_REVIEW.value
        assert f"（由 Mica 采购管理系统为用户 {buyer.display_name} 自动发起）" in approval.reason
        assert len(approval.items) == 1

        # Verify PO.amount_paid is still 0 while pending approval.
        await db.refresh(po)
        assert po.amount_paid == Decimal("0")

        # Duplicate submit against the same schedule must fail with 409.
        with pytest.raises(HTTPException) as exc_info:
            await svc.submit_payment_approval(
                db,
                buyer,
                reason="dup",
                payment_deadline=date(2026, 12, 5),
                node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
                items=[
                    {
                        "schedule_id": str(schedule.id),
                        "project_name": "x",
                        "contract_entity": d0["contract_entity"],
                        "amount": "300000",
                        "contract_document_ids": [str(contract_doc.id)],
                    }
                ],
            )
        assert exc_info.value.status_code == 409

        # Now simulate finance finishing 办理付款并上传回单 while overall status is STILL PENDING.
        fake_client.get_approval_instance.return_value = {
            "code": 0,
            "data": {
                "serial_number": "202612030001",
                "status": "PENDING",
                "task_list": [
                    {
                        "node_id": "8832e68108f554fe492b8f1d7b0abc7c",
                        "node_name": "办理付款并上传回单",
                        "status": "APPROVED",
                        "start_time": "5000",
                        "end_time": "1764000000000",
                    },
                    {
                        "node_id": "a2515a54f179d40f11247e8fac85cc6f",
                        "node_name": "补交发票",
                        "status": "PENDING",
                        "start_time": "6000",
                    },
                ],
                "timeline": [
                    {
                        "type": "PASS",
                        "create_time": "1764000000000",
                        "node_key": "HANDLER_97918_2224598",
                        "open_id": "ou_fin",
                        "files": [
                            {
                                "title": "bank_receipt.jpg",
                                "type": "image",
                                "url": "https://p6-approval-sign.feishucdn.com/receipt.jpg",
                            }
                        ],
                    }
                ],
            },
        }

        synced = await svc.sync_feishu_approval_instance(db, "INST-TEST-001", client=fake_client)
        assert synced is not None
        assert synced.business_stage == FeishuPaymentStage.PAID_PENDING_INVOICE.value
        assert synced.paid_at is not None
        assert len(synced.receipt_document_ids) == 1

        await db.refresh(po)
        await db.refresh(schedule)
        pay_rec = await db.get(PaymentRecord, synced.items[0].payment_record_id)
        assert pay_rec is not None
        assert pay_rec.status == PaymentStatus.CONFIRMED.value
        assert pay_rec.transaction_ref == "202612030001"
        assert schedule.status == ScheduleItemStatus.PAID.value
        assert po.amount_paid == Decimal("300000")

        # Syncing a second time MUST be strictly idempotent (never double-count PO.amount_paid).
        synced2 = await svc.sync_feishu_approval_instance(db, "INST-TEST-001", client=fake_client)
        await db.refresh(po)
        assert po.amount_paid == Decimal("300000")
        assert len(synced2.receipt_document_ids) == 1


@pytest.mark.asyncio
async def test_submit_permission_error_rolls_back_cleanly(seeded_db_session):
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)

    buyer = (await db.execute(select(User).where(User.username == "admin"))).scalar_one()
    buyer.feishu_user_id = "u_buyer_02"
    await db.flush()

    _company, _pr, _po, _contract, schedule, contract_doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )

    fake_client = AsyncMock()
    fake_client._request.side_effect = FeishuError("no contact scope", code=99991672)
    fake_client.get_approval_definition.return_value = {"code": 0, "data": SAMPLE_DEFINITION_DATA}
    fake_client.upload_approval_file.return_value = {"code": "FILE_CODE_123"}
    fake_client.create_approval_instance.side_effect = FeishuError(
        "feishu.api_error: 99991672 Access denied", code=99991672
    )
    fake_client.close.return_value = None

    with (
        patch("app.services.feishu.payment_approval.FeishuClient", return_value=fake_client),
        patch(
            "app.services.feishu.payment_approval.generate_payment_document",
            new=AsyncMock(return_value=(b"fake-xlsx", "pay_form.xlsx")),
        ),
        patch(
            "app.services.documents.read_document_bytes",
            new=AsyncMock(return_value=b"%PDF-1.4 fake"),
        ),
    ):
        with pytest.raises(HTTPException) as exc_info:
            await svc.submit_payment_approval(
                db,
                buyer,
                reason="test",
                payment_deadline=date(2026, 12, 5),
                node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
                items=[
                    {
                        "schedule_id": str(schedule.id),
                        "project_name": "test",
                        "contract_entity": "示例私募基金管理有限公司",
                        "amount": "300000",
                        "has_invoice": False,
                        "auto_generate_payment_form": True,
                        "contract_document_ids": [str(contract_doc.id)],
                    }
                ],
            )
        assert exc_info.value.status_code == 403

    # Ensure zero orphan approval rows remain.
    rows = (await db.execute(select(FeishuPaymentApproval))).scalars().all()
    assert len(rows) == 0


@pytest.mark.asyncio
async def test_link_existing_instance_and_reject_cancels_pending_payment(seeded_db_session):
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)

    buyer = (await db.execute(select(User).where(User.username == "admin"))).scalar_one()
    buyer.feishu_user_id = "u_buyer_03"
    await db.flush()

    _company, _pr, po, _contract, schedule, _doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )

    fake_client = AsyncMock()
    fake_client.get_approval_instance.return_value = {
        "code": 0,
        "data": {
            "approval_code": SAMPLE_APPROVAL_CODE,
            "serial_number": "202612030099",
            "status": "REJECTED",
            "user_id": "u_buyer_03",
            "form": json.dumps(
                [
                    {"id": svc.WIDGET_REASON, "value": "linked reason"},
                    {"id": svc.WIDGET_DEADLINE, "value": "2026-12-05T00:00:00+08:00"},
                    {
                        "id": svc.WIDGET_DETAILS,
                        "value": [
                            [
                                {"id": svc.WIDGET_PROJECT, "value": "Linked Project"},
                                {
                                    "id": svc.WIDGET_AMOUNT,
                                    "value": 300000,
                                    "ext": {"currency": "CNY"},
                                },
                                {"id": svc.WIDGET_ENTITY, "value": "示例私募基金管理有限公司"},
                                {"id": svc.WIDGET_HAS_INVOICE, "value": "不包含，付款后再补充"},
                            ]
                        ],
                    },
                ],
                ensure_ascii=False,
            ),
            "task_list": [],
            "timeline": [],
        },
    }
    fake_client.close.return_value = None

    with patch("app.services.feishu.payment_approval.FeishuClient", return_value=fake_client):
        linked = await svc.link_existing_feishu_approval(
            db,
            buyer,
            instance_code="INST-EXISTING-001",
            schedule_ids=[schedule.id],
        )

    assert linked.source == "linked"
    assert linked.business_stage == FeishuPaymentStage.REJECTED.value
    pay_rec = await db.get(PaymentRecord, linked.items[0].payment_record_id)
    assert pay_rec is not None
    assert pay_rec.status == PaymentStatus.CANCELLED.value
    await db.refresh(po)
    assert po.amount_paid == Decimal("0")


@pytest.mark.asyncio
async def test_list_pending_schedules_includes_contract_and_po_preview_metadata(
    seeded_db_session,
):
    db = seeded_db_session
    buyer = (await db.execute(select(User).where(User.username == "admin"))).scalar_one()
    _company, pr, po, contract, schedule, _doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )
    po.amount_paid = Decimal("100000")
    await db.flush()

    # Also add a PO-attached schedule to verify reverse contract lookup.
    po_schedule = PaymentSchedule(
        id=new_uuid(),
        po_id=po.id,
        installment_no=2,
        label="到货尾款",
        planned_amount=Decimal("200000"),
        planned_date=date(2026, 12, 20),
        status=ScheduleItemStatus.PLANNED.value,
    )
    db.add(po_schedule)
    await db.flush()

    rows = await svc.list_pending_schedules_for_feishu(db)
    by_sid = {r["schedule_id"]: r for r in rows}

    assert str(schedule.id) in by_sid
    r1 = by_sid[str(schedule.id)]
    assert r1["contract_number"] == contract.contract_number
    assert r1["contract_title"] == contract.title
    assert r1["contract_total"] == str(contract.total_amount)
    assert r1["po_number"] == po.po_number
    assert Decimal(r1["po_amount_paid"]) == Decimal("100000")
    assert r1["pr_number"] == pr.pr_number

    assert str(po_schedule.id) in by_sid
    r2 = by_sid[str(po_schedule.id)]
    # Reverse-resolved contract from PO!
    assert r2["contract_id"] == str(contract.id)
    assert r2["contract_number"] == contract.contract_number
    assert r2["po_id"] == str(po.id)


async def test_format_mica_reason_is_idempotent_and_approver_labels_prefer_named_users(
    seeded_db_session,
):
    db = seeded_db_session
    alice = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    admin = (await db.execute(select(User).where(User.username == "admin"))).scalar_one()

    once = svc._format_mica_initiated_reason("支付首付款", alice)
    assert once == f"支付首付款\n（由 Mica 采购管理系统为用户 {alice.display_name} 自动发起）"
    # Calling twice must not duplicate the footnote.
    assert svc._format_mica_initiated_reason(once, alice) == once

    # Even if built-in admin shares a Feishu user_id with a named colleague,
    # the named colleague's display_name must win in the approver picker.
    shared_uid = "uid_shared_test_001"
    admin.feishu_user_id = shared_uid
    alice.feishu_user_id = shared_uid
    await db.flush()

    labels, _ = await svc._resolve_approver_labels(
        db,
        ["ou_shared_001"],
        {"ou_shared_001": shared_uid},
        client=None,
    )
    assert labels["ou_shared_001"] == alice.display_name


async def test_auto_ingest_uploaded_invoice_on_submit_and_payment_out_fields(
    seeded_db_session, tmp_path, monkeypatch
):
    from app.models import Invoice
    from app.schemas import PaymentListOut
    from app.services.invoice_extract import InvoiceExtract

    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)
    buyer = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    buyer.feishu_user_id = "u_buyer_inv_01"
    await db.flush()

    _company, _pr, _po, _contract, schedule, contract_doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )
    monkeypatch.setattr("app.services.documents._media_root", lambda: tmp_path)

    # Write both fake contract and invoice PDFs under tmp_path/uploads media root.
    (tmp_path / "uploads" / "aa").mkdir(parents=True, exist_ok=True)
    (tmp_path / "uploads" / "aa" / "fake.pdf").write_bytes(b"%PDF-1.4 dummy contract")
    inv_file = tmp_path / "uploads" / "aa" / "26312000006158888416.pdf"
    inv_file.write_bytes(b"%PDF-1.4 dummy invoice content")
    inv_doc = Document(
        id=new_uuid(),
        storage_key="aa/26312000006158888416.pdf",
        storage_backend="local",
        original_filename="26312000006158888416.pdf",
        content_type="application/pdf",
        file_size=inv_file.stat().st_size,
        content_hash=f"hash-{new_uuid()}",
        doc_category="invoice",
        uploaded_by_id=buyer.id,
    )
    db.add(inv_doc)
    await db.flush()

    fake = AsyncMock()
    fake._request.side_effect = FeishuError("no contact scope", code=99991672)
    fake.get_approval_definition.return_value = {"code": 0, "data": SAMPLE_DEFINITION_DATA}
    fake.upload_approval_file.return_value = {"code": "FILE_CODE_INV", "url": "https://x"}
    fake.create_approval_instance.return_value = {
        "code": 0,
        "data": {"instance_code": "INST-AUTO-INV-1"},
    }
    fake.get_approval_instance.return_value = {
        "code": 0,
        "data": {
            "serial_number": "202612070099",
            "status": "PENDING",
            "task_list": [],
            "timeline": [],
        },
    }

    async def _fake_extract(_db, _actor, _content, _ct, _fn=""):
        return InvoiceExtract(
            invoice_number="263120000061588",  # truncated 15-digit OCR should be completed to 20-digit
            invoice_date="2026-09-28",
            seller_tax_id="91310114786745425W",
            subtotal="5973451.33",
            tax_amount="776548.67",
            total_amount="6750000.00",
            currency="CNY",
            confidence=0.9,
        )

    monkeypatch.setattr("app.services.invoice_extract.extract_invoice", _fake_extract)

    with (
        patch.object(svc, "FeishuClient", return_value=fake),
        patch.object(
            svc,
            "generate_payment_document",
            new=AsyncMock(return_value=(b"xlsx-bytes", "payment_form.xlsx")),
        ),
    ):
        approval = await svc.submit_payment_approval(
            db,
            buyer,
            reason="支付首付款含发票",
            payment_deadline=date(2026, 12, 10),
            node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
            items=[
                {
                    "schedule_id": str(schedule.id),
                    "is_foreign": False,
                    "project_name": "ACME Compute Nodes",
                    "fee_attribution": "rd",
                    "contract_entity": _company.name_zh,
                    "contract_number": _contract.contract_number,
                    "amount": "6750000.00",
                    "currency": "CNY",
                    "payee_name": "Acme Hardware Co",
                    "payee_bank": "ICBC",
                    "payee_bank_account": "62220001",
                    "has_invoice": True,
                    "invoice_id": None,
                    "auto_generate_payment_form": True,
                    "contract_document_ids": [str(contract_doc.id)],
                    "invoice_document_ids": [str(inv_doc.id)],
                }
            ],
        )

    # Verify formal Invoice was created with complete 20-digit invoice number and exact tax split.
    inv = (
        await db.execute(select(Invoice).where(Invoice.invoice_number == "26312000006158888416"))
    ).scalar_one()
    assert inv.subtotal == Decimal("5973451.33")
    assert inv.tax_amount == Decimal("776548.67")
    assert inv.total_amount == Decimal("6750000.00")
    assert inv.tax_number == "91310114786745425W"
    assert inv.invoice_date == date(2026, 9, 28)

    # Verify PaymentRecord and FeishuPaymentApprovalItem are both linked to the created Invoice,
    # and PaymentListOut serializes invoice_timing & invoice_id cleanly.
    item_out = approval.items[0]
    assert item_out.invoice_id == inv.id
    payment = await db.get(PaymentRecord, item_out.payment_record_id)
    assert payment is not None
    assert payment.invoice_id == inv.id
    assert payment.invoice_timing == "prepaid"
    serialized = PaymentListOut.model_validate(payment)
    assert serialized.invoice_timing == "prepaid"
    assert serialized.invoice_id == inv.id


async def _ingest(db, monkeypatch, *, ordered: str = "1000000", **read):
    """Read an invoice for a PO with one line of 4 pieces that costs ``ordered``."""
    from app.services.invoice_extract import InvoiceExtract

    buyer = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    _company, _pr, po, contract, _schedule, doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )
    item = POItem(
        po_id=po.id,
        line_no=1,
        item_name="Node",
        qty=Decimal("4"),
        unit_price=Decimal(ordered) / 4,
        amount=Decimal(ordered),
    )
    db.add(item)
    await db.flush()
    monkeypatch.setattr(
        "app.services.documents.read_document_bytes", AsyncMock(return_value=b"%PDF-1.4")
    )
    fields = {
        "invoice_number": "26000000000000000009",
        "invoice_date": "2026-09-28",
        "subtotal": "300000.01",
        "tax_amount": "39000.00",
        "total_amount": "339000.01",
        **read,
    }
    monkeypatch.setattr(
        "app.services.invoice_extract.extract_invoice",
        AsyncMock(return_value=InvoiceExtract(**fields)),
    )
    invoice = await svc._auto_ingest_invoice_documents(
        db,
        buyer,
        supplier_id=contract.supplier_id,
        currency="CNY",
        project_name="Nodes",
        doc_ids=[doc.id],
        po_id=po.id,
        contract_id=contract.id,
    )
    line = None
    if invoice is not None:
        line = (
            await db.execute(select(InvoiceLine).where(InvoiceLine.invoice_id == invoice.id))
        ).scalar_one()
    return invoice, line, item


@pytest.mark.parametrize(
    "read",
    [
        {"tax_amount": None},
        {"tax_amount": "0", "subtotal": "339000.01"},
        {"subtotal": None, "tax_amount": None},
        {"subtotal": None, "tax_amount": None, "total_amount": None},
        {"total_amount": "300000.01"},
        {"invoice_date": None},
    ],
)
async def test_auto_ingest_leaves_unclear_invoices_to_a_person(
    seeded_db_session, monkeypatch, read
):
    invoice, _line, item = await _ingest(seeded_db_session, monkeypatch, **read)
    assert invoice is None
    assert item.qty_invoiced in (None, Decimal("0"))


async def test_auto_ingest_does_not_claim_a_quantity_for_a_part_payment(
    seeded_db_session, monkeypatch
):
    invoice, line, item = await _ingest(seeded_db_session, monkeypatch)
    assert (invoice.subtotal, invoice.tax_amount) == (Decimal("300000.01"), Decimal("39000.00"))
    assert (line.line_type, line.po_item_id) == ("note", item.id)
    assert item.qty_invoiced in (None, Decimal("0"))


@pytest.mark.parametrize("ordered", ["339000.01", "300000.01"])
async def test_auto_ingest_counts_the_line_when_it_is_invoiced_in_full(
    seeded_db_session, monkeypatch, ordered
):
    invoice, line, item = await _ingest(seeded_db_session, monkeypatch, ordered=ordered)
    # 300000.01 does not divide by 4 within four decimals of a cent; the total stays exact.
    assert invoice.subtotal == Decimal("300000.01")
    assert (line.line_type, line.qty, item.qty_invoiced) == ("product", 4, 4)


async def test_metadata_filters_stale_cross_app_defaults_and_resolves_userid_labels(
    seeded_db_session,
):
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)

    # Set fallback label & default mgmt approver keyed by tenant-wide user_id
    param_labels = (
        await db.execute(
            select(SystemParameter).where(SystemParameter.key == "feishu.payment_approver_labels")
        )
    ).scalar_one()
    param_labels.value = {"uid_team_01": "Team Approver A", "uid_mgmt_01": "Mgmt Approver B"}

    param_mgmt = (
        await db.execute(
            select(SystemParameter).where(
                SystemParameter.key == "feishu.payment_default_mgmt_approvers"
            )
        )
    ).scalar_one()
    param_mgmt.value = ["uid_mgmt_01"]

    buyer = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    buyer.feishu_user_id = "uid_buyer_x"

    # Seed a prior approval whose approvers_json holds STALE open_ids from an old Feishu app
    old_appr = FeishuPaymentApproval(
        id=new_uuid(),
        instance_code="INST-OLD-APP-1",
        approval_code=SAMPLE_APPROVAL_CODE,
        initiator_id=buyer.id,
        reason="Old app approval",
        feishu_status="APPROVED",
        business_stage=FeishuPaymentStage.COMPLETED.value,
        source="mica",
        approvers_json={
            "node_team": ["ou_old_app_team_999"],
            "node_mgmt": ["ou_old_app_mgmt_999"],
        },
    )
    db.add(old_appr)
    await db.commit()

    gw_def = json.loads(json.dumps(SAMPLE_DEFINITION_DATA))
    gw_def["viewers"] = [
        {"id": "ou_gw_team_01", "type": "USER", "user_id": "uid_team_01"},
        {"id": "ou_gw_mgmt_01", "type": "USER", "user_id": "uid_mgmt_01"},
    ]
    gw_def["node_list"] = [
        {
            "node_id": "node_team",
            "name": "团队复核",
            "node_type": "AND",
            "need_approver": True,
            "approver_chosen_multi": True,
            "approver_chosen_range": [{"approver_range_ids": ["ou_gw_team_01"]}],
        },
        {
            "node_id": "node_mgmt",
            "name": "管理审批",
            "node_type": "AND",
            "need_approver": True,
            "approver_chosen_multi": True,
            "approver_chosen_range": [{"approver_range_ids": ["ou_gw_mgmt_01"]}],
        },
    ]

    from unittest.mock import MagicMock

    from app.services.feishu.pam_gateway import FeishuApprovalGatewayClient

    fake_gw = MagicMock(spec=FeishuApprovalGatewayClient)
    fake_gw.get_approval_definition = AsyncMock(return_value={"code": 0, "data": gw_def})
    fake_gw.close = AsyncMock()

    with patch("app.services.feishu.payment_approval._make_approval_client", return_value=fake_gw):
        meta = await svc.get_payment_approval_metadata(db, buyer, refresh=True)

    # Stale old-app open_ids MUST be stripped; uid_mgmt_01 resolves to ou_gw_mgmt_01!
    assert "node_team" not in meta["default_approvers"]
    assert meta["default_approvers"]["node_mgmt"] == ["ou_gw_mgmt_01"]

    team_node = next(n for n in meta["selectable_nodes"] if n["node_id"] == "node_team")
    mgmt_node = next(n for n in meta["selectable_nodes"] if n["node_id"] == "node_mgmt")
    assert team_node["candidates"][0]["name"] == "Team Approver A"
    assert mgmt_node["candidates"][0]["name"] == "Mgmt Approver B"

    # Submitting with stale old-app open_id is rejected cleanly with 400
    with patch("app.services.feishu.payment_approval._make_approval_client", return_value=fake_gw):
        with pytest.raises(HTTPException) as exc:
            await svc.submit_payment_approval(
                db,
                buyer,
                reason="Test stale approver",
                payment_deadline=date(2026, 12, 31),
                node_approvers={
                    "node_team": ["ou_gw_team_01"],
                    "node_mgmt": ["ou_old_app_mgmt_999"],
                },
                items=[
                    {
                        "schedule_id": str(new_uuid()),
                        "contract_entity": "X",
                        "project_name": "P",
                        "amount": Decimal("1"),
                    }
                ],
            )
    assert exc.value.status_code == 400
    assert "approver_invalid" in str(exc.value.detail)


async def test_metadata_recovers_non_viewer_approver_names_from_recent_instances(
    seeded_db_session,
):
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)

    param_labels = (
        await db.execute(
            select(SystemParameter).where(SystemParameter.key == "feishu.payment_approver_labels")
        )
    ).scalar_one()
    param_labels.value = {"uid_non_viewer": "NonViewer Approver"}

    buyer = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    buyer.feishu_user_id = "uid_buyer_nv"
    await db.commit()

    gw_def = json.loads(json.dumps(SAMPLE_DEFINITION_DATA))
    gw_def["viewers"] = []  # Candidate is NOT in definition viewers
    gw_def["node_list"] = [
        {
            "node_id": "node_team",
            "name": "团队复核",
            "node_type": "AND",
            "need_approver": True,
            "approver_chosen_multi": True,
            "approver_chosen_range": [{"approver_range_ids": ["ou_gw_non_viewer_01"]}],
        },
    ]

    from unittest.mock import MagicMock

    from app.services.feishu.pam_gateway import FeishuApprovalGatewayClient

    fake_gw = MagicMock(spec=FeishuApprovalGatewayClient)
    fake_gw.get_approval_definition = AsyncMock(return_value={"code": 0, "data": gw_def})
    fake_gw.list_approval_instances = AsyncMock(
        return_value={"code": 0, "data": {"instance_code_list": ["INST-NV-1"]}}
    )
    fake_gw.get_approval_instance = AsyncMock(
        return_value={
            "code": 0,
            "data": {
                "instance_code": "INST-NV-1",
                "task_list": [
                    {"open_id": "ou_gw_non_viewer_01", "user_id": "uid_non_viewer"},
                ],
                "timeline": [],
            },
        }
    )
    fake_gw.close = AsyncMock()

    with patch("app.services.feishu.payment_approval._make_approval_client", return_value=fake_gw):
        meta = await svc.get_payment_approval_metadata(db, buyer, refresh=True)

    team_node = meta["selectable_nodes"][0]
    assert team_node["candidates"][0]["user_id"] == "uid_non_viewer"
    assert team_node["candidates"][0]["name"] == "NonViewer Approver"


async def test_long_contract_number_and_idempotency_and_remote_orphan_guard(
    seeded_db_session, tmp_path, monkeypatch
):
    """Regression for JQIV20261224005: long contract_number (>24 chars) must not truncate
    on payment_records.payment_number, idempotency_key replays safely, and pending remote
    orphans with matching bill_number block duplicate creation with 409.
    """
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)
    buyer = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    buyer.feishu_user_id = "u_buyer_long"
    await db.flush()

    _company, _pr, _po, contract, schedule, contract_doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )
    contract.contract_number = "ALY20260624181810068774_V6"  # 26 chars -> PAY-...-001 = 34 chars!
    schedule.bill_number = "ACMEIV20261224099"
    await db.commit()

    monkeypatch.setattr("app.services.documents._media_root", lambda: tmp_path)
    (tmp_path / "uploads" / "aa").mkdir(parents=True, exist_ok=True)
    (tmp_path / "uploads" / "aa" / "fake.pdf").write_bytes(b"%PDF-1.4 dummy")

    fake_client = AsyncMock()
    fake_client.get_approval_definition.return_value = {"code": 0, "data": SAMPLE_DEFINITION_DATA}
    fake_client.upload_approval_file.return_value = {"code": "FILE-CODE-LONG"}
    fake_client.list_approval_instances.return_value = {
        "code": 0,
        "data": {"instance_code_list": []},
    }
    fake_client.create_approval_instance.return_value = {
        "code": 0,
        "data": {"instance_code": "INST-LONG-001"},
    }
    fake_client.get_approval_instance.return_value = {
        "code": 0,
        "data": {
            "serial_number": "202612240099",
            "status": "PENDING",
            "task_list": [],
            "timeline": [],
        },
    }
    fake_client.close = AsyncMock()

    with (
        patch("app.services.feishu.payment_approval.FeishuClient", return_value=fake_client),
        patch(
            "app.services.feishu.payment_approval.generate_payment_document",
            new=AsyncMock(return_value=(b"fake-xlsx", "pay_form.xlsx")),
        ),
        patch(
            "app.services.documents.read_document_bytes",
            new=AsyncMock(return_value=b"%PDF-1.4 fake"),
        ),
    ):
        appr = await svc.submit_payment_approval(
            db,
            buyer,
            reason="Long contract number test",
            payment_deadline=date(2026, 12, 25),
            node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
            idempotency_key="idem-long-0001",
            items=[
                {
                    "schedule_id": str(schedule.id),
                    "project_name": "Aliyun Cloud",
                    "contract_entity": "示例私募基金管理有限公司",
                    "contract_number": schedule.bill_number,
                    "amount": "1139121.92",
                    "currency": "CNY",
                    "contract_document_ids": [str(contract_doc.id)],
                }
            ],
        )
        assert appr.instance_code == "INST-LONG-001"
        assert appr.items[0].payment_record is not None
        assert len(appr.items[0].payment_record.payment_number) == 34

        # Replay with the same idempotency_key returns existing approval instead of error/dup
        replayed = await svc.submit_payment_approval(
            db,
            buyer,
            reason="Long contract number test",
            payment_deadline=date(2026, 12, 25),
            node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
            idempotency_key="idem-long-0001",
            items=[
                {
                    "schedule_id": str(schedule.id),
                    "project_name": "Aliyun Cloud",
                    "contract_entity": "示例私募基金管理有限公司",
                    "contract_number": schedule.bill_number,
                    "amount": "1139121.92",
                    "currency": "CNY",
                    "contract_document_ids": [str(contract_doc.id)],
                }
            ],
        )
        assert replayed.id == appr.id
        assert fake_client.create_approval_instance.await_count == 1

    # Now test remote orphan guard on a fresh schedule with matching bill_number
    from app.models import PaymentSchedule

    sched2 = PaymentSchedule(
        id=new_uuid(),
        contract_id=contract.id,
        installment_no=2,
        label="Orphan Guard Test",
        planned_amount=Decimal("500"),
        bill_number="ACMEIV20261224888",
    )
    db.add(sched2)
    await db.commit()

    fake_orphan_client = AsyncMock()
    fake_orphan_client.get_approval_definition.return_value = {
        "code": 0,
        "data": SAMPLE_DEFINITION_DATA,
    }
    fake_orphan_client.upload_approval_file.return_value = {"code": "FILE-CODE-2"}
    fake_orphan_client.list_approval_instances.return_value = {
        "code": 0,
        "data": {"instance_code_list": ["INST-ORPHAN-99"]},
    }
    fake_orphan_client.get_approval_instance.return_value = {
        "code": 0,
        "data": {
            "instance_code": "INST-ORPHAN-99",
            "serial_number": "202612240888",
            "status": "PENDING",
            "form": json.dumps(
                [
                    {
                        "id": svc.WIDGET_DETAILS,
                        "value": [[{"id": svc.WIDGET_CONTRACT_NO, "value": "ACMEIV20261224888"}]],
                    }
                ]
            ),
        },
    }
    fake_orphan_client.close = AsyncMock()

    with (
        patch("app.services.feishu.payment_approval.FeishuClient", return_value=fake_orphan_client),
        patch(
            "app.services.feishu.payment_approval.generate_payment_document",
            new=AsyncMock(return_value=(b"fake-xlsx", "pay_form.xlsx")),
        ),
        patch(
            "app.services.documents.read_document_bytes",
            new=AsyncMock(return_value=b"%PDF-1.4 fake"),
        ),
    ):
        with pytest.raises(HTTPException) as exc_orphan:
            await svc.submit_payment_approval(
                db,
                buyer,
                reason="Should be blocked by orphan guard",
                payment_deadline=date(2026, 12, 25),
                node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
                items=[
                    {
                        "schedule_id": str(sched2.id),
                        "project_name": "Aliyun Cloud",
                        "contract_entity": "示例私募基金管理有限公司",
                        "contract_number": "ACMEIV20261224888",
                        "amount": "500",
                        "currency": "CNY",
                        "contract_document_ids": [str(contract_doc.id)],
                    }
                ],
            )
    assert exc_orphan.value.status_code == 409
    assert "remote_duplicate_pending" in str(exc_orphan.value.detail)
    assert fake_orphan_client.create_approval_instance.await_count == 0


@pytest.mark.parametrize("field", ["invoice_id", "invoice_document_ids"])
async def test_submit_refuses_an_invoice_marked_as_coming_later(seeded_db_session, field):
    """Storing it would file the payment as postpaid while it already has its invoice."""
    db = seeded_db_session
    svc.clear_definition_cache()
    await _seed_feishu_params(db)
    buyer = (await db.execute(select(User).where(User.username == "alice"))).scalar_one()
    buyer.feishu_user_id = "u_buyer_later"
    await db.flush()
    _company, _pr, _po, _contract, schedule, contract_doc = await _seed_contract_schedule_graph(
        db, buyer=buyer
    )
    invoice_id = str(new_uuid())
    fake_client = AsyncMock()
    fake_client.get_approval_definition.return_value = {"code": 0, "data": SAMPLE_DEFINITION_DATA}

    with patch.object(svc, "FeishuClient", return_value=fake_client):
        with pytest.raises(HTTPException) as exc:
            await svc.submit_payment_approval(
                db,
                buyer,
                reason="Invoice later",
                payment_deadline=date(2026, 12, 25),
                node_approvers={"node_team": ["ou_team_1"], "node_mgmt": ["ou_mgmt_1"]},
                items=[
                    {
                        "schedule_id": str(schedule.id),
                        "project_name": "Racks",
                        "contract_entity": "示例私募基金管理有限公司",
                        "amount": "300000",
                        "contract_document_ids": [str(contract_doc.id)],
                        "has_invoice": False,
                        field: invoice_id if field == "invoice_id" else [invoice_id],
                    }
                ],
            )

    assert (exc.value.status_code, exc.value.detail) == (400, "feishu.invoice_marked_as_later")
    fake_client.upload_approval_file.assert_not_awaited()
    fake_client.create_approval_instance.assert_not_awaited()
