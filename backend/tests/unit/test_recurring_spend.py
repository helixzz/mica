"""Comprehensive tests for ADR 0007: recurring service contracts, monthly bills, exception approval, Feishu/template/invoice PO-free compatibility & budget fix."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models import (
    ApprovalBizType,
    AuditLog,
    BillExceptionStatus,
    BillingCycle,
    BillingMode,
    ContractType,
    CostCenter,
    Department,
    Document,
    InvoiceStatus,
    PaymentRecord,
    ScheduleItemStatus,
    ServiceCategory,
    Supplier,
    User,
    UserRole,
)
from app.schemas import (
    BatchConfirmServiceBillsIn,
    ConfirmServiceBillIn,
    ContractCreateIn,
    RecurringContractAmendIn,
    RecurringContractRenewIn,
)
from app.services import approval as approval_svc
from app.services import contracts as contract_svc
from app.services import document_templates as tpl_svc
from app.services import flow as flow_svc
from app.services import payment_schedule as sched_svc
from app.services import recurring_spend as rec_svc


async def _user(db: AsyncSession, username: str) -> User:
    return (await db.execute(select(User).where(User.username == username))).scalar_one()


async def _make_user(
    db: AsyncSession, *, role: str, company_id, department_id=None, prefix: str = "ru"
) -> User:
    uid = uuid4().hex[:8]
    u = User(
        username=f"{prefix}_{uid}",
        email=f"{prefix}_{uid}@mica.local",
        display_name=f"{prefix}_{uid}",
        password_hash=hash_password("MicaDev2026!"),
        role=role,
        company_id=company_id,
        department_id=department_id,
        is_active=True,
    )
    db.add(u)
    await db.flush()
    return u


async def test_recurring_contract_full_lifecycle_exception_approval_and_payment(seeded_db_session):
    db = seeded_db_session
    alice = await _user(db, "alice")  # it_buyer (专职采购)
    bob = await _user(db, "bob")  # dept_manager
    supplier = (await db.execute(select(Supplier).limit(1))).scalar_one()
    cc = (await db.execute(select(CostCenter).limit(1))).scalar_one()

    it_owner = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        prefix="itops",
    )

    # 1. Create a PO-free usage-based USD cloud contract with 3 monthly schedules
    contract = await rec_svc.create_recurring_contract(
        db,
        alice,
        ContractCreateIn(
            contract_type="recurring_service",
            title="AWS 公有云年度托管协议",
            supplier_id=supplier.id,
            company_id=bob.company_id,
            department_id=bob.department_id,
            cost_center_id=cc.id,
            owner_id=it_owner.id,
            service_category=ServiceCategory.CLOUD.value,
            billing_mode=BillingMode.USAGE_BASED.value,
            billing_cycle=BillingCycle.MONTHLY.value,
            billing_day=15,
            currency="USD",
            estimated_period_amount=Decimal("5000"),
            monthly_budget_cap=Decimal("8000"),
            total_amount=Decimal("60000"),
            effective_date=date(2026, 1, 1),
            expiry_date=date(2026, 3, 31),
            auto_generate_schedules=True,
        ),
    )
    assert contract.po_id is None
    assert contract.contract_type == ContractType.RECURRING_SERVICE.value
    assert len(contract.schedules) == 3
    assert [s.billing_period for s in contract.schedules] == ["2026-01", "2026-02", "2026-03"]

    # replace_schedule must be forbidden on recurring contracts
    with pytest.raises(HTTPException) as exc_rep:
        await sched_svc.replace_schedule(
            db, [{"label": "hack", "planned_amount": "1"}], contract_id=contract.id
        )
    assert exc_rep.value.status_code == 409

    jan = contract.schedules[0]

    # Payment execution blocked before service confirmation
    with pytest.raises(HTTPException) as exc_unconf:
        await sched_svc.execute_schedule_item(
            db, jan.installment_no, "bank_transfer", None, None, None, contract_id=contract.id
        )
    assert exc_unconf.value.status_code == 409

    # 2. IT confirms January bill ABOVE monthly budget cap ($9,500 > $8,000) -> triggers exception approval!
    jan = await rec_svc.confirm_service_bill(
        db,
        it_owner,
        jan.id,
        ConfirmServiceBillIn(confirmed_amount=Decimal("9500"), note="1月GPU训练临时扩容"),
    )
    assert jan.bill_number is not None
    assert jan.confirmed_amount == Decimal("9500")
    assert jan.actual_amount is None  # NEVER pollute actual_amount before payment!
    assert jan.exception_status == BillExceptionStatus.PENDING_APPROVAL.value
    assert jan.active_approval_instance_id is not None

    # Summary paid_total must still be 0 (three-amount decoupling!) and total_mismatch must be False
    summary = await sched_svc.build_summary_for(db, contract_id=contract.id)
    assert summary["paid_total"] == Decimal("0")
    assert summary["total_mismatch"] is False

    # Payment execution blocked while exception_status == pending_approval
    with pytest.raises(HTTPException) as exc_pending:
        await sched_svc.execute_schedule_item(
            db, jan.installment_no, "bank_transfer", None, None, None, contract_id=contract.id
        )
    assert exc_pending.value.status_code == 409

    # 3. Dept manager returns exception approval -> status becomes 'returned' (no deadlock!)
    inst = await approval_svc.get_instance_for_biz(db, ApprovalBizType.RECURRING_BILL.value, jan.id)
    assert inst is not None
    await approval_svc.act_on_task(db, bob, inst.id, "return", "请补充具体实例费用说明")
    await db.commit()
    await db.refresh(jan)
    assert jan.exception_status == BillExceptionStatus.RETURNED.value

    # Resubmitting with same amount requires a note
    with pytest.raises(HTTPException) as exc_note:
        await rec_svc.confirm_service_bill(
            db, it_owner, jan.id, ConfirmServiceBillIn(confirmed_amount=Decimal("9500"))
        )
    assert exc_note.value.status_code == 422

    # Resubmit with revised explanation -> creates new instance (version 2)
    old_inst_id = jan.active_approval_instance_id
    jan = await rec_svc.confirm_service_bill(
        db,
        it_owner,
        jan.id,
        ConfirmServiceBillIn(
            confirmed_amount=Decimal("9500"), note="附详细账单明细，研发A项目占用"
        ),
    )
    assert jan.confirmation_version == 2
    assert jan.active_approval_instance_id != old_inst_id
    assert jan.exception_status == BillExceptionStatus.PENDING_APPROVAL.value

    # Approve new instance -> may have multiple stages (dept_manager -> procurement_mgr)
    inst2 = await approval_svc.get_instance_for_biz(
        db, ApprovalBizType.RECURRING_BILL.value, jan.id
    )
    assert inst2 is not None
    await approval_svc.act_on_task(db, bob, inst2.id, "approve", "同意")
    await db.commit()
    inst2_check = await approval_svc.get_instance_for_biz(
        db, ApprovalBizType.RECURRING_BILL.value, jan.id
    )
    if inst2_check and inst2_check.status == "pending":
        dave = await _user(db, "dave")
        await approval_svc.act_on_task(db, dave, inst2_check.id, "approve", "采购经理复核同意")
        await db.commit()
    await db.refresh(jan)
    assert jan.exception_status == BillExceptionStatus.APPROVED.value

    # 4. Amount tampering on payment execution rejected (locked to confirmed_amount=9500)
    with pytest.raises(HTTPException) as exc_amt:
        await sched_svc.execute_schedule_item(
            db,
            jan.installment_no,
            "bank_transfer",
            None,
            None,
            Decimal("12000"),
            contract_id=contract.id,
        )
    assert exc_amt.value.status_code == 409

    # 5. Execute PO-free payment cleanly + verify build_context works with po=None
    ctx = tpl_svc.build_context(
        None, contract, supplier, jan, actor=alice, company=contract.company
    )
    assert ctx["po"]["po_number"] == jan.bill_number
    assert ctx["schedule"]["effective_amount_raw"] == "9500.0000"

    paid_jan = await sched_svc.execute_schedule_item(
        db,
        jan.installment_no,
        "bank_transfer",
        "WIRE-AWS-001",
        None,
        None,
        contract_id=contract.id,
        invoice_timing="postpaid",
    )
    await db.commit()
    assert paid_jan.status == ScheduleItemStatus.PAID.value
    assert paid_jan.actual_amount == Decimal("9500.0000")
    pmt = await db.get(PaymentRecord, paid_jan.payment_record_id)
    assert pmt is not None
    assert pmt.po_id is None
    assert pmt.contract_id == contract.id
    assert pmt.currency == "USD"


async def test_fixed_bill_undo_batch_amend_renew_and_service_invoice(seeded_db_session):
    db = seeded_db_session
    alice = await _user(db, "alice")
    bob = await _user(db, "bob")
    supplier = (await db.execute(select(Supplier).limit(1))).scalar_one()
    cc = (await db.execute(select(CostCenter).limit(1))).scalar_one()

    it_owner = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        prefix="itfixed",
    )
    other_dept = Department(company_id=bob.company_id, code="OTHER-D", name_zh="其他部")
    db.add(other_dept)
    await db.flush()
    other_it = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=other_dept.id,
        prefix="itother",
    )

    contract = await rec_svc.create_recurring_contract(
        db,
        alice,
        ContractCreateIn(
            contract_type="recurring_service",
            title="张江 IDC 机柜托管",
            supplier_id=supplier.id,
            company_id=bob.company_id,
            department_id=bob.department_id,
            cost_center_id=cc.id,
            owner_id=it_owner.id,
            service_category=ServiceCategory.IDC.value,
            billing_mode=BillingMode.FIXED.value,
            billing_cycle=BillingCycle.MONTHLY.value,
            billing_day=10,
            currency="CNY",
            estimated_period_amount=Decimal("20000"),
            total_amount=Decimal("60000"),
            effective_date=date(2026, 4, 1),
            expiry_date=date(2026, 6, 30),
            auto_generate_schedules=True,
        ),
    )

    # Cross-department IT specialist CANNOT see or confirm this contract
    with pytest.raises(HTTPException) as exc_iso:
        await flow_svc.get_contract(db, contract.id, actor=other_it)
    assert exc_iso.value.status_code == 403

    # Batch confirm April & May, then undo May
    apr, may, _jun = contract.schedules[0], contract.schedules[1], contract.schedules[2]
    confirmed = await rec_svc.batch_confirm_fixed_bills(
        db, it_owner, BatchConfirmServiceBillsIn(schedule_ids=[apr.id, may.id])
    )
    assert len(confirmed) == 2
    assert all(s.bill_number is not None for s in confirmed)

    may_undone = await rec_svc.unconfirm_service_bill(db, it_owner, may.id)
    assert may_undone.service_confirmed_at is None
    assert may_undone.confirmed_amount is None

    # Mid-term amendment from 2026-05 updates May & June planned_amount, leaves confirmed April intact
    amended = await rec_svc.amend_recurring_contract(
        db,
        alice,
        contract.id,
        RecurringContractAmendIn(
            effective_period="2026-05",
            estimated_period_amount=Decimal("25000"),
            change_reason="5月起增配 2 个机柜",
        ),
    )
    assert amended.current_version == 2
    scheds = {s.billing_period: s for s in amended.schedules}
    assert scheds["2026-04"].planned_amount == Decimal("20000.0000")
    assert scheds["2026-05"].planned_amount == Decimal("25000.0000")
    assert scheds["2026-06"].planned_amount == Decimal("25000.0000")

    # One-click renewal creates child contract & suppresses old contract from expiring_contracts
    renewed = await rec_svc.renew_recurring_contract(
        db, alice, contract.id, RecurringContractRenewIn(auto_generate_schedules=True)
    )
    assert renewed.parent_contract_id == contract.id
    assert renewed.effective_date == date(2026, 7, 1)
    expiring = await contract_svc.expiring_contracts(db, within_days=3650)
    assert contract.id not in {c.id for c in expiring}

    # Service invoice linked to recurring contract with explicit USD currency lands MATCHED!
    doc = Document(
        storage_key=f"test/{uuid4().hex}.pdf",
        storage_backend="local",
        original_filename="idc-inv.pdf",
        content_type="application/pdf",
        file_size=123,
        content_hash=uuid4().hex,
        doc_category="invoice",
        uploaded_by_id=alice.id,
    )
    db.add(doc)
    await db.flush()
    inv, validations = await flow_svc.create_invoice(
        db,
        alice,
        supplier_id=supplier.id,
        invoice_number=f"SVC-INV-{uuid4().hex[:6]}",
        invoice_date=date(2026, 4, 15),
        lines_in=[
            {
                "line_type": "service",
                "item_name": "4月IDC机柜费",
                "qty": Decimal("1"),
                "unit_price": Decimal("20000"),
                "tax_amount": Decimal("1200"),
            }
        ],
        attachment_document_ids=[doc.id],
        contract_id=contract.id,
        currency="USD",
    )
    assert inv.contract_id == contract.id
    assert inv.currency == "USD"
    assert inv.status == InvoiceStatus.MATCHED.value
    assert validations[0]["severity"] == "ok"


async def test_dashboard_budget_summary_no_longer_double_counts_and_includes_recurring(
    seeded_db_session,
):
    from app.api.v1.dashboard import get_budget_summary

    db = seeded_db_session
    admin = await _user(db, "admin")
    bob = await _user(db, "bob")
    supplier = (await db.execute(select(Supplier).limit(1))).scalar_one()

    cc = CostCenter(
        code=f"CC-REC-{uuid4().hex[:6]}",
        label_zh="基础设施预算中心",
        label_en="Infra CC",
        annual_budget=Decimal("100000"),
        budget_start_date=date(2026, 1, 1),
        budget_end_date=date(2026, 12, 31),
    )
    db.add(cc)
    await db.flush()

    contract = await rec_svc.create_recurring_contract(
        db,
        admin,
        ContractCreateIn(
            contract_type="recurring_service",
            title="专线月租",
            supplier_id=supplier.id,
            company_id=bob.company_id,
            department_id=bob.department_id,
            cost_center_id=cc.id,
            owner_id=admin.id,
            service_category=ServiceCategory.NETWORK.value,
            billing_mode=BillingMode.FIXED.value,
            billing_cycle=BillingCycle.MONTHLY.value,
            billing_day=5,
            currency="CNY",
            estimated_period_amount=Decimal("10000"),
            total_amount=Decimal("10000"),
            effective_date=date(2026, 1, 1),
            expiry_date=date(2026, 1, 31),
            auto_generate_schedules=True,
        ),
    )
    jan = contract.schedules[0]
    await rec_svc.confirm_service_bill(
        db, admin, jan.id, ConfirmServiceBillIn(confirmed_amount=Decimal("10000"))
    )
    paid_jan = await sched_svc.execute_schedule_item(
        db,
        jan.installment_no,
        "bank_transfer",
        "WIRE-NET-1",
        None,
        None,
        contract_id=contract.id,
        invoice_timing="postpaid",
    )
    # Pin payment_date inside 2026 budget window
    pmt = await db.get(PaymentRecord, paid_jan.payment_record_id)
    assert pmt is not None
    pmt.payment_date = date(2026, 1, 10)
    await db.commit()

    summary = await get_budget_summary(admin, db)
    row = next(i for i in summary.items if i.cost_center_id == str(cc.id))
    # Must equal exactly 10000.0 (not 0 and not 20000!)
    assert row.actual_spend == 10000.0
    assert row.utilization_pct == 10.0


async def test_bimonthly_billing_cycle_generates_two_month_intervals(seeded_db_session):
    db = seeded_db_session
    alice = await _user(db, "alice")
    bob = await _user(db, "bob")
    supplier = (await db.execute(select(Supplier).limit(1))).scalar_one()
    cc = (await db.execute(select(CostCenter).limit(1))).scalar_one()

    contract = await rec_svc.create_recurring_contract(
        db,
        alice,
        ContractCreateIn(
            contract_type="recurring_service",
            title="双月线路专线服务",
            supplier_id=supplier.id,
            company_id=bob.company_id,
            department_id=bob.department_id,
            cost_center_id=cc.id,
            owner_id=bob.id,
            service_category=ServiceCategory.NETWORK.value,
            billing_mode=BillingMode.FIXED.value,
            billing_cycle=BillingCycle.BIMONTHLY.value,
            billing_day=15,
            currency="CNY",
            estimated_period_amount=Decimal("3200"),
            total_amount=Decimal("9600"),
            effective_date=date(2026, 7, 1),
            expiry_date=date(2026, 12, 31),
            auto_generate_schedules=True,
        ),
    )
    assert [s.billing_period for s in contract.schedules] == ["2026-07", "2026-09", "2026-11"]


async def test_strict_recurring_rbac_collaborators_and_sod_no_self_approval(seeded_db_session):
    db = seeded_db_session
    alice = await _user(db, "alice")  # it_buyer
    bob = await _user(db, "bob")  # dept_manager
    dave = await _user(db, "dave")  # procurement_mgr
    supplier = (await db.execute(select(Supplier).limit(1))).scalar_one()
    cc = (await db.execute(select(CostCenter).limit(1))).scalar_one()

    # Same-department IT specialists: owner, backup collaborator, and unrelated colleague
    it_owner = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        prefix="itown",
    )
    it_collab = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        prefix="itcol",
    )
    it_peer = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        prefix="itpeer",
    )
    biz_requester_owner = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        prefix="reqown",
    )
    plain_requester = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        prefix="reqplain",
    )

    c_it = await rec_svc.create_recurring_contract(
        db,
        alice,
        ContractCreateIn(
            contract_type="recurring_service",
            title="核心机房托管（严格权限测试）",
            supplier_id=supplier.id,
            company_id=bob.company_id,
            department_id=bob.department_id,
            cost_center_id=cc.id,
            owner_id=it_owner.id,
            collaborator_ids=[it_collab.id],
            service_category=ServiceCategory.IDC.value,
            billing_mode=BillingMode.FIXED.value,
            billing_cycle=BillingCycle.MONTHLY.value,
            billing_day=10,
            currency="CNY",
            estimated_period_amount=Decimal("50000"),
            monthly_budget_cap=Decimal("60000"),
            total_amount=Decimal("100000"),
            effective_date=date(2026, 12, 1),
            expiry_date=date(2027, 1, 31),
            auto_generate_schedules=True,
        ),
    )

    # 1. Same-dept IT peer who is NOT owner or collaborator MUST NOT see or confirm!
    with pytest.raises(HTTPException) as exc_peer_view:
        await flow_svc.get_contract(db, c_it.id, actor=it_peer)
    assert exc_peer_view.value.status_code == 403
    with pytest.raises(HTTPException) as exc_peer_confirm:
        await rec_svc.confirm_service_bill(
            db, it_peer, c_it.schedules[0].id, ConfirmServiceBillIn()
        )
    assert exc_peer_confirm.value.status_code == 403

    # 2. Same-dept dept_manager (bob) CAN view, but CANNOT confirm someone else's bill!
    viewed_by_bob = await flow_svc.get_contract(db, c_it.id, actor=bob)
    assert viewed_by_bob.id == c_it.id
    with pytest.raises(HTTPException) as exc_bob_confirm:
        await rec_svc.confirm_service_bill(db, bob, c_it.schedules[0].id, ConfirmServiceBillIn())
    assert exc_bob_confirm.value.status_code == 403

    # 3. Backup collaborator CAN view and confirm!
    viewed_by_collab = await flow_svc.get_contract(db, c_it.id, actor=it_collab)
    assert viewed_by_collab.id == c_it.id
    confirmed_s0 = await rec_svc.confirm_service_bill(
        db, it_collab, c_it.schedules[0].id, ConfirmServiceBillIn()
    )
    assert confirmed_s0.service_confirmed_by_id == it_collab.id

    # 4. Business-line requester designated as owner CAN see & confirm ONLY their own contract;
    #    plain requester with no assigned contracts remains fail-closed 403!
    c_req = await rec_svc.create_recurring_contract(
        db,
        alice,
        ContractCreateIn(
            contract_type="recurring_service",
            title="行情数据订阅（业务责任人）",
            supplier_id=supplier.id,
            company_id=bob.company_id,
            department_id=bob.department_id,
            cost_center_id=cc.id,
            owner_id=biz_requester_owner.id,
            service_category=ServiceCategory.SAAS.value,
            billing_mode=BillingMode.FIXED.value,
            billing_cycle=BillingCycle.MONTHLY.value,
            billing_day=10,
            currency="CNY",
            estimated_period_amount=Decimal("10000"),
            total_amount=Decimal("10000"),
            effective_date=date(2026, 12, 1),
            expiry_date=date(2026, 12, 31),
            auto_generate_schedules=True,
        ),
    )
    req_bills = await rec_svc.list_monthly_bills(db, biz_requester_owner)
    assert {b.contract_id for b in req_bills} == {c_req.id}
    with pytest.raises(HTTPException) as exc_req_other:
        await flow_svc.get_contract(db, c_it.id, actor=biz_requester_owner)
    assert exc_req_other.value.status_code == 403
    req_confirmed = await rec_svc.confirm_service_bill(
        db, biz_requester_owner, c_req.schedules[0].id, ConfirmServiceBillIn()
    )
    assert req_confirmed.service_confirmed_by_id == biz_requester_owner.id

    with pytest.raises(HTTPException) as exc_plain:
        await rec_svc.list_monthly_bills(db, plain_requester)
    assert exc_plain.value.status_code == 403
    access_plain = await rec_svc.get_recurring_access(db, plain_requester)
    assert access_plain["has_recurring_access"] is False
    access_owner = await rec_svc.get_recurring_access(db, biz_requester_owner)
    assert access_owner["has_recurring_access"] is True

    # 5. SoD anti-self-approval: when procurement_mgr (dave) confirms an over-cap bill,
    #    exception approval MUST NOT be assigned to dave himself (must escalate to admin/other)!
    s1 = await rec_svc.confirm_service_bill(
        db,
        dave,
        c_it.schedules[1].id,
        ConfirmServiceBillIn(confirmed_amount=Decimal("200000"), note="超额应急扩容"),
    )
    assert s1.exception_status == BillExceptionStatus.PENDING_APPROVAL.value
    inst = await approval_svc.get_instance_for_biz(db, ApprovalBizType.RECURRING_BILL.value, s1.id)
    assert inst is not None
    assert all(task.assignee_id != dave.id for task in inst.tasks)


async def test_update_and_batch_shift_billing_periods_for_arrears_billing(seeded_db_session):
    db = seeded_db_session
    alice = await _user(db, "alice")
    bob = await _user(db, "bob")
    supplier = (await db.execute(select(Supplier).limit(1))).scalar_one()
    cc = (await db.execute(select(CostCenter).limit(1))).scalar_one()

    contract = await rec_svc.create_recurring_contract(
        db,
        alice,
        ContractCreateIn(
            contract_type="recurring_service",
            title="阿里云后付费月账单",
            supplier_id=supplier.id,
            company_id=bob.company_id,
            department_id=bob.department_id,
            cost_center_id=cc.id,
            owner_id=bob.id,
            service_category=ServiceCategory.CLOUD.value,
            billing_mode=BillingMode.USAGE_BASED.value,
            billing_cycle=BillingCycle.MONTHLY.value,
            billing_day=25,
            currency="CNY",
            estimated_period_amount=Decimal("10000"),
            total_amount=Decimal("30000"),
            effective_date=date(2026, 12, 1),
            expiry_date=date(2027, 2, 28),
            auto_generate_schedules=True,
        ),
    )
    assert [s.billing_period for s in contract.schedules] == ["2026-12", "2027-01", "2027-02"]

    # 1) Batch shift all 3 schedules back by -1 month (e.g. Dec 2026 pays Nov 2026 bill)
    shifted = await rec_svc.batch_update_billing_periods(
        db,
        bob,
        schedule_ids=[s.id for s in contract.schedules],
        month_offset=-1,
    )
    assert sorted(s.billing_period for s in shifted) == ["2026-11", "2026-12", "2027-01"]
    dec_sched = next(s for s in shifted if s.billing_period == "2026-12")
    assert "2026-12" in dec_sched.label

    # 2) Duplicate billing_period on same contract is rejected with 409
    with pytest.raises(HTTPException) as exc_dup:
        await rec_svc.update_bill_billing_period(db, alice, dec_sched.id, "2026-11")
    assert exc_dup.value.status_code == 409

    # 3) Confirming a bill can also update its billing_period in the same step
    nov_sched = next(s for s in shifted if s.billing_period == "2026-11")
    confirmed = await rec_svc.confirm_service_bill(
        db,
        bob,
        nov_sched.id,
        ConfirmServiceBillIn(confirmed_amount=Decimal("12000"), billing_period="2026-10"),
    )
    assert confirmed.billing_period == "2026-10"


async def _fixed_contract(db: AsyncSession, **overrides):
    """A fixed-rent contract owned by alice with one bill, 2026-01."""
    alice = await _user(db, "alice")
    bob = await _user(db, "bob")
    fields = {
        "contract_type": "recurring_service",
        "title": "ACME rack rental",
        "supplier_id": (await db.execute(select(Supplier.id).limit(1))).scalar_one(),
        "company_id": bob.company_id,
        "department_id": bob.department_id,
        "cost_center_id": (await db.execute(select(CostCenter.id).limit(1))).scalar_one(),
        "owner_id": alice.id,
        "service_category": ServiceCategory.IDC.value,
        "billing_mode": BillingMode.FIXED.value,
        "billing_cycle": BillingCycle.MONTHLY.value,
        "billing_day": 10,
        "estimated_period_amount": Decimal("20000"),
        "monthly_budget_cap": Decimal("25000"),
        "effective_date": date(2026, 1, 1),
        "expiry_date": date(2026, 1, 31),
    } | overrides
    return alice, await rec_svc.create_recurring_contract(db, alice, ContractCreateIn(**fields))


@pytest.mark.parametrize(
    "stage", ["in_review", "waiting_paper", "finance_review", "paying", "paid_pending_invoice"]
)
async def test_bill_shows_every_stage_of_a_running_feishu_approval(seeded_db_session, stage):
    """Without the stage the workbench offers to pay and to undo a bill already in approval."""
    from app.models import FeishuPaymentApproval, FeishuPaymentApprovalItem

    db = seeded_db_session
    alice, contract = await _fixed_contract(db)
    bill = contract.schedules[0]
    await rec_svc.confirm_service_bill(db, alice, bill.id, ConfirmServiceBillIn())
    approval = FeishuPaymentApproval(
        instance_code=f"INST-{stage}", approval_code="X", business_stage=stage, serial_number="SN-1"
    )
    db.add(approval)
    await db.flush()
    db.add(
        FeishuPaymentApprovalItem(
            approval_id=approval.id, payment_schedule_id=bill.id, amount=Decimal("20000")
        )
    )
    await db.flush()

    (out,) = await rec_svc.list_monthly_bills(db, alice, contract_id=contract.id)

    assert (out.feishu_approval_stage, out.feishu_approval_serial) == (stage, "SN-1")
    with pytest.raises(HTTPException) as exc:
        await rec_svc.unconfirm_service_bill(db, alice, bill.id)
    assert exc.value.detail == "schedule_item.payment_in_progress"


def _amend(**fields) -> RecurringContractAmendIn:
    return RecurringContractAmendIn(effective_period="2026-01", change_reason="new terms", **fields)


@pytest.mark.parametrize("no_cap", [None, Decimal("0")], ids=["null", "zero"])
async def test_amend_removes_the_cap_and_automatic_confirmation_with_it(seeded_db_session, no_cap):
    """Without a cap nothing holds back a fixed bill, so a person has to confirm it."""
    db = seeded_db_session
    alice, contract = await _fixed_contract(db, auto_confirm_fixed=True)

    amended = await rec_svc.amend_recurring_contract(
        db, alice, contract.id, _amend(monthly_budget_cap=no_cap)
    )

    assert amended.monthly_budget_cap is None
    assert amended.auto_confirm_fixed is False
    audit = (
        await db.execute(
            select(AuditLog).where(
                AuditLog.event_type == "contract.recurring_amended",
                AuditLog.resource_id == str(contract.id),
            )
        )
    ).scalar_one()
    assert audit.metadata_json["diff"] == {
        "monthly_budget_cap": {"old": "25000", "new": None},
        "auto_confirm_fixed": {"old": True, "new": False},
    }
    result = await rec_svc.process_recurring_bills_daily(db)
    assert result["auto_confirmed"] == 0


async def test_amend_leaves_alone_what_is_not_sent(seeded_db_session):
    db = seeded_db_session
    alice, contract = await _fixed_contract(db, auto_confirm_fixed=True)

    amended = await rec_svc.amend_recurring_contract(
        db, alice, contract.id, _amend(estimated_period_amount=Decimal("21000"))
    )

    assert amended.monthly_budget_cap == Decimal("25000")
    assert amended.auto_confirm_fixed is True


async def test_automatic_confirmation_survives_when_there_never_was_a_cap(seeded_db_session):
    """The form always sends the field; an empty one that was empty before changes nothing."""
    db = seeded_db_session
    alice, contract = await _fixed_contract(db, auto_confirm_fixed=True, monthly_budget_cap=None)

    amended = await rec_svc.amend_recurring_contract(
        db, alice, contract.id, _amend(monthly_budget_cap=None)
    )
    renewed = await rec_svc.renew_recurring_contract(
        db, alice, contract.id, RecurringContractRenewIn(monthly_budget_cap=None)
    )

    assert amended.auto_confirm_fixed is True
    assert renewed.auto_confirm_fixed is True


async def test_renewal_keeps_or_removes_the_cap_as_asked(seeded_db_session):
    db = seeded_db_session
    alice, contract = await _fixed_contract(db, auto_confirm_fixed=True, notes="old note")

    same = await rec_svc.renew_recurring_contract(
        db, alice, contract.id, RecurringContractRenewIn()
    )
    assert (same.monthly_budget_cap, same.auto_confirm_fixed, same.notes) == (
        Decimal("25000"),
        True,
        "old note",
    )

    without = await rec_svc.renew_recurring_contract(
        db, alice, contract.id, RecurringContractRenewIn(monthly_budget_cap=None, notes=None)
    )
    assert (without.monthly_budget_cap, without.auto_confirm_fixed, without.notes) == (
        None,
        False,
        None,
    )


async def test_expected_amount_cannot_be_cleared(seeded_db_session):
    """New bills are planned from it: saying "done" and keeping the old one is no answer."""
    db = seeded_db_session
    alice, contract = await _fixed_contract(db)

    with pytest.raises(HTTPException) as amend:
        await rec_svc.amend_recurring_contract(
            db, alice, contract.id, _amend(estimated_period_amount=None)
        )
    with pytest.raises(HTTPException) as renew:
        await rec_svc.renew_recurring_contract(
            db, alice, contract.id, RecurringContractRenewIn(estimated_period_amount=None)
        )

    for exc in (amend, renew):
        assert (exc.value.status_code, exc.value.detail) == (
            422,
            "contract.estimated_period_amount_required",
        )


@pytest.mark.parametrize("no_cap", [None, Decimal("0")])
async def test_editing_the_cap_away_stops_automatic_confirmation(seeded_db_session, no_cap):
    """The plain edit endpoint must not be a way around the rule for amending."""
    db = seeded_db_session
    alice, contract = await _fixed_contract(
        db, auto_confirm_fixed=True, monthly_budget_cap=Decimal("25000")
    )

    raised = await flow_svc.update_contract(
        db, alice, contract.id, {"monthly_budget_cap": Decimal("30000")}
    )
    assert raised.auto_confirm_fixed is True

    edited = await flow_svc.update_contract(
        db, alice, contract.id, {"monthly_budget_cap": no_cap, "auto_confirm_fixed": True}
    )
    assert edited.auto_confirm_fixed is False
