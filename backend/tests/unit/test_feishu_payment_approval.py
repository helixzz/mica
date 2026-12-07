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
    PaymentRecord,
    PaymentSchedule,
    PaymentStatus,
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
