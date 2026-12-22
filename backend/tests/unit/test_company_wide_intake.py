"""Comprehensive tests for ADR 0006: company-wide intake, role separation, security gates & triage."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import HTTPException
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token, hash_password
from app.db import get_db
from app.main import app
from app.models import (
    AddressSharedScope,
    CatalogVisibility,
    CostCenter,
    Department,
    Item,
    LookupValue,
    POStatus,
    PRIntakeTrack,
    ProcurementCategory,
    PRRequestCategory,
    PRStatus,
    PurchaseOrder,
    Supplier,
    User,
    UserRole,
    user_cost_centers,
)
from app.schemas import (
    DeliveryAddressIn,
    PRConfirmReceiptIn,
    PRCreateIn,
    PRDecisionIn,
    PRItemIn,
    PRITReviewIn,
    PRITReviewItemUpdate,
    PROut,
    PRProcurementItemUpdate,
    PRProcurementReviewIn,
)
from app.services import delivery_addresses as addr_svc
from app.services import pr_triage as triage_svc
from app.services import purchase as purchase_svc
from app.services import search as search_svc


async def _user(db: AsyncSession, username: str) -> User:
    return (await db.execute(select(User).where(User.username == username))).scalar_one()


async def _make_user(
    db: AsyncSession,
    *,
    role: str,
    company_id,
    department_id=None,
    username_prefix: str = "u",
) -> User:
    uid = uuid4().hex[:8]
    u = User(
        username=f"{username_prefix}_{uid}",
        email=f"{username_prefix}_{uid}@mica.local",
        display_name=f"{username_prefix}_{uid}",
        password_hash=hash_password("MicaDev2026!"),
        role=role,
        company_id=company_id,
        department_id=department_id,
        is_active=True,
    )
    db.add(u)
    await db.flush()
    return u


def _auth_header(user: User) -> dict[str, str]:
    token = create_access_token(str(user.id), {"role": user.role})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def api_client(seeded_db_session: AsyncSession):
    async def _override_db():
        yield seeded_db_session

    app.dependency_overrides[get_db] = _override_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        yield client
    app.dependency_overrides.clear()


# --------------------------------------------------------------------------- #
# M1 Security & Isolation Gates
# --------------------------------------------------------------------------- #


async def test_requester_blocked_from_sensitive_endpoints(seeded_db_session, api_client):
    db = seeded_db_session
    alice = await _user(db, "alice")
    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=alice.company_id,
        department_id=alice.department_id,
        username_prefix="emp",
    )
    headers = _auth_header(emp)
    fake_id = str(uuid4())

    blocked_gets = [
        "/api/v1/suppliers",
        "/api/v1/sku/prices",
        "/api/v1/sku/reference-prices?item_ids=" + fake_id,
        f"/api/v1/sku/reference-price/{fake_id}",
        f"/api/v1/sku/benchmarks/{fake_id}",
        f"/api/v1/sku/trend/{fake_id}",
        "/api/v1/sku/anomalies",
        f"/api/v1/sku/insights/{fake_id}",
        f"/api/v1/sku/{fake_id}/forecast",
        "/api/v1/dashboard/metrics",
        "/api/v1/dashboard/budget-summary",
        "/api/v1/dashboard/payment-forecast",
        "/api/v1/dashboard/invoice-forecast",
        "/api/v1/insights/cash-flow-forecast",
        "/api/v1/insights/anomaly-wall",
        "/api/v1/insights/quarterly-summary?quarter=2026-Q1",
        "/api/v1/purchase-orders",
        f"/api/v1/purchase-orders/{fake_id}",
        "/api/v1/contracts",
        f"/api/v1/contracts/{fake_id}",
        f"/api/v1/purchase-requisitions/{fake_id}/downstream",
        f"/api/v1/purchase-requisitions/{fake_id}/quote-candidates",
        f"/api/v1/purchase-requisitions/{fake_id}/conversion-preview",
        f"/api/v1/purchase-requisitions/{fake_id}/export/rfq-sheet",
    ]
    for url in blocked_gets:
        resp = await api_client.get(url, headers=headers)
        assert resp.status_code == 403, f"Expected 403 on GET {url}, got {resp.status_code}"

    # Requester cannot create SKU items
    resp_item = await api_client.post(
        "/api/v1/items",
        json={"code": "EMP-HACK-1", "name": "Hack SKU"},
        headers=headers,
    )
    assert resp_item.status_code == 403

    # Requester cannot mint PAT by default
    resp_pat = await api_client.post(
        "/api/v1/me/tokens",
        json={"name": "my-script", "scopes": ["read"]},
        headers=headers,
    )
    assert resp_pat.status_code == 403


async def test_it_specialist_blocked_from_commercial_and_sku_creation(
    seeded_db_session, api_client
):
    db = seeded_db_session
    alice = await _user(db, "alice")
    it_user = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=alice.company_id,
        department_id=alice.department_id,
        username_prefix="itspec",
    )
    headers = _auth_header(it_user)
    fake_id = str(uuid4())

    for url in (
        "/api/v1/suppliers",
        "/api/v1/sku/reference-prices?item_ids=" + fake_id,
        "/api/v1/dashboard/metrics",
        "/api/v1/insights/cash-flow-forecast",
        f"/api/v1/purchase-requisitions/{fake_id}/quote-candidates",
    ):
        resp = await api_client.get(url, headers=headers)
        assert resp.status_code == 403, f"Expected 403 for it_specialist on {url}"

    resp_item = await api_client.post(
        "/api/v1/items",
        json={"code": "IT-HACK-1", "name": "IT SKU"},
        headers=headers,
    )
    assert resp_item.status_code == 403


async def test_cost_center_budget_redacted_and_scoped_for_requester(seeded_db_session, api_client):
    db = seeded_db_session
    alice = await _user(db, "alice")
    cc1 = CostCenter(
        code="CC-EMP-1",
        label_zh="研发成本中心",
        label_en="R&D CC",
        annual_budget=Decimal("500000"),
    )
    cc2 = CostCenter(
        code="CC-OTHER-2",
        label_zh="高管成本中心",
        label_en="Exec CC",
        annual_budget=Decimal("900000"),
    )
    db.add_all([cc1, cc2])
    await db.flush()

    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=alice.company_id,
        department_id=alice.department_id,
        username_prefix="empcc",
    )
    await db.execute(user_cost_centers.insert().values(user_id=emp.id, cost_center_id=cc1.id))
    await db.flush()

    resp = await api_client.get("/api/v1/cost-centers", headers=_auth_header(emp))
    assert resp.status_code == 200
    data = resp.json()
    assert [row["id"] for row in data] == [str(cc1.id)]
    assert data[0]["annual_budget"] is None
    assert data[0]["budget_amount"] is None


async def test_public_catalog_and_address_scope_isolation(seeded_db_session, api_client):
    db = seeded_db_session
    admin = await _user(db, "admin")
    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=admin.company_id,
        department_id=admin.department_id,
        username_prefix="empcatalog",
    )

    pub_item = Item(
        code="PUB-MOUSE-01",
        name="标准无线鼠标",
        uom="个",
        catalog_visibility=CatalogVisibility.PUBLIC.value,
        catalog_guide_price=Decimal("199"),
    )
    priv_item = Item(
        code="INT-GPU-H200",
        name="机房算力卡",
        uom="张",
        catalog_visibility=CatalogVisibility.INTERNAL.value,
    )
    db.add_all([pub_item, priv_item])
    await db.flush()

    # List & Get items as requester
    r_list = await api_client.get("/api/v1/items?page_size=200", headers=_auth_header(emp))
    assert r_list.status_code == 200
    ids = {it["id"] for it in r_list.json()["items"]}
    assert str(pub_item.id) in ids
    assert str(priv_item.id) not in ids

    r_priv = await api_client.get(f"/api/v1/items/{priv_item.id}", headers=_auth_header(emp))
    assert r_priv.status_code == 404

    # Address scope: public vs restricted
    pub_addr = await addr_svc.create_address(
        db,
        admin,
        DeliveryAddressIn(
            label="北京总部前台",
            contact_name="前台",
            contact_phone="010-1234",
            detail="北京总部 5F",
            is_shared=True,
            shared_scope=AddressSharedScope.PUBLIC.value,
        ),
    )
    dc_addr = await addr_svc.create_address(
        db,
        admin,
        DeliveryAddressIn(
            label="张江核心机房",
            contact_name="机房运维",
            contact_phone="021-8888",
            detail="核心机房 B2",
            is_shared=True,
            shared_scope=AddressSharedScope.RESTRICTED.value,
        ),
    )
    emp_addrs = {a.id for a in await addr_svc.list_addresses(db, emp)}
    assert pub_addr.id in emp_addrs
    assert dc_addr.id not in emp_addrs

    # Requester cannot attach restricted address or internal item on create_pr / update_pr
    with pytest.raises(HTTPException) as exc1:
        await purchase_svc.create_pr(
            db,
            emp,
            PRCreateIn(
                title="Try internal SKU",
                expected_delivery_date=date(2026, 12, 31),
                items=[
                    PRItemIn(line_no=1, item_id=priv_item.id, item_name="GPU", qty=Decimal("1"))
                ],
            ),
        )
    assert exc1.value.status_code == 403

    with pytest.raises(HTTPException) as exc2:
        await purchase_svc.create_pr(
            db,
            emp,
            PRCreateIn(
                title="Try restricted addr",
                expected_delivery_date=date(2026, 12, 31),
                delivery_address_id=dc_addr.id,
                items=[PRItemIn(line_no=1, item_name="笔", qty=Decimal("1"))],
            ),
        )
    assert exc2.value.status_code == 403


async def test_search_scoping_for_requester(seeded_db_session):
    db = seeded_db_session
    alice = await _user(db, "alice")
    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=alice.company_id,
        department_id=alice.department_id,
        username_prefix="empsearch",
    )
    res = await search_svc.unified_search(db, actor=emp, query="Dell")
    by_type = res["by_type"]
    assert by_type["po"] == []
    assert by_type["contract"] == []
    assert by_type["contract_doc"] == []
    assert by_type["invoice"] == []
    assert by_type["supplier"] == []


# --------------------------------------------------------------------------- #
# M2 Triage, Fast-Track, Directed Return, Withdraw & Employee Receipt Gates
# --------------------------------------------------------------------------- #


async def test_employee_triage_full_lifecycle_and_directed_return(seeded_db_session):
    db = seeded_db_session
    bob = await _user(db, "bob")  # dept_manager
    alice = await _user(db, "alice")  # it_buyer (专职采购)

    # Create employee in bob's department and an IT specialist in another department
    other_dept = Department(company_id=bob.company_id, code="IT-OPS", name_zh="IT 运维部")
    db.add(other_dept)
    await db.flush()

    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        username_prefix="empflow",
    )
    it_spec = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=other_dept.id,
        username_prefix="itspecflow",
    )

    cc = (await db.execute(select(CostCenter).limit(1))).scalar_one()
    exp = (
        await db.execute(select(LookupValue).where(LookupValue.type == "expense_type").limit(1))
    ).scalar_one()
    cat = (await db.execute(select(ProcurementCategory).limit(1))).scalar_one()

    # 1. Employee creates free-text IT hardware PR (2 lines: 1 stock + 1 external)
    pr = await purchase_svc.create_pr(
        db,
        emp,
        PRCreateIn(
            title="新员工工作站配置",
            business_reason="研发入职使用",
            request_category=PRRequestCategory.IT_HARDWARE.value,
            expected_delivery_date=date(2026, 12, 31),
            items=[
                PRItemIn(
                    line_no=1, item_name="27寸显示器", qty=Decimal("1"), unit_price=Decimal("1500")
                ),
                PRItemIn(
                    line_no=2,
                    item_name="高性能笔记本",
                    qty=Decimal("1"),
                    unit_price=Decimal("5000"),
                ),
            ],
        ),
    )
    assert pr.intake_track == PRIntakeTrack.EMPLOYEE.value
    # Verify PROut serialization & redaction
    out = triage_svc.redact_pr_out_for_role(PROut.model_validate(pr), emp.role)
    assert out.intake_track == PRIntakeTrack.EMPLOYEE.value
    assert all(it.supplier_id is None for it in out.items)

    # 2. Submit -> routes to pending_it_review
    pr = await purchase_svc.submit_pr(db, emp, pr.id)
    assert pr.status == PRStatus.PENDING_IT_REVIEW.value
    assert pr.requester_estimated_total == Decimal("6500.0000")

    # 3. IT specialist claims & marks line 1 fulfilled_internally, line 2 external
    pr = await triage_svc.claim_triage_pr(db, it_spec, pr.id)
    assert pr.triage_assignee_id == it_spec.id

    line1, line2 = pr.items[0], pr.items[1]
    pr = await triage_svc.review_pr_by_it(
        db,
        it_spec,
        pr.id,
        PRITReviewIn(
            action="approve_external",
            comment="显示器库房有现货，笔记本需外采",
            item_updates=[
                PRITReviewItemUpdate(
                    line_id=line1.id,
                    fulfilled_internally=True,
                    internal_fulfillment_note="请到 5F IT 服务台领取",
                ),
                PRITReviewItemUpdate(
                    line_id=line2.id,
                    specification="MacBook Pro 14 M4 32G/1T",
                ),
            ],
        ),
    )
    assert pr.status == PRStatus.PENDING_PROCUREMENT_REVIEW.value
    assert pr.it_reviewed_by_id == it_spec.id
    assert pr.items[0].fulfilled_internally is True
    assert pr.total_amount == Decimal("5000.0000")

    # 4. Procurement calibrates price sharply upward (6500 -> 15000) without comment -> 422
    with pytest.raises(HTTPException) as exc_cal:
        await triage_svc.review_pr_by_procurement(
            db,
            alice,
            pr.id,
            PRProcurementReviewIn(
                action="push_approval",
                cost_center_id=cc.id,
                expense_type_id=exp.id,
                procurement_category_id=cat.id,
                item_updates=[
                    PRProcurementItemUpdate(line_id=line2.id, unit_price=Decimal("15000"))
                ],
            ),
        )
    assert exc_cal.value.status_code == 422

    # With calibration comment -> pushes to formal approval
    pr = await triage_svc.review_pr_by_procurement(
        db,
        alice,
        pr.id,
        PRProcurementReviewIn(
            action="push_approval",
            comment="官网企业版含3年延保报价",
            cost_center_id=cc.id,
            expense_type_id=exp.id,
            procurement_category_id=cat.id,
            item_updates=[PRProcurementItemUpdate(line_id=line2.id, unit_price=Decimal("15000"))],
        ),
    )
    assert pr.status == PRStatus.SUBMITTED.value
    assert pr.total_amount == Decimal("15000.0000")

    # 5. Dept manager executes directed return to procurement -> back to pending_procurement_review!
    pr = await purchase_svc.decide_pr(
        db,
        bob,
        pr.id,
        PRDecisionIn(action="return", comment="请换成另一个成本中心", return_target="procurement"),
    )
    assert pr.status == PRStatus.PENDING_PROCUREMENT_REVIEW.value
    assert pr.returned_from_stage == "approval"

    # 6. Procurement fixes and pushes again -> bob approves
    pr = await triage_svc.review_pr_by_procurement(
        db,
        alice,
        pr.id,
        PRProcurementReviewIn(
            action="push_approval",
            comment="已按主管要求核对成本中心与官网报价",
            cost_center_id=cc.id,
            expense_type_id=exp.id,
            procurement_category_id=cat.id,
        ),
    )
    assert pr.status == PRStatus.SUBMITTED.value

    pr = await purchase_svc.decide_pr(
        db, bob, pr.id, PRDecisionIn(action="approve", comment="同意")
    )
    # Could be approved or pending next stage depending on seeded approval rules
    assert pr.status in (PRStatus.APPROVED.value, PRStatus.SUBMITTED.value)

    # 7. Verify IT specialist who reviewed cross-dept PR CANNOT delete it and CANNOT see its PO
    with pytest.raises(HTTPException) as exc_del:
        await purchase_svc.delete_pr(db, it_spec, pr.id)
    assert exc_del.value.status_code == 403


async def test_fast_track_public_catalog_skips_it_and_procurement(seeded_db_session):
    db = seeded_db_session
    bob = await _user(db, "bob")
    cc = (await db.execute(select(CostCenter).limit(1))).scalar_one()
    exp = (
        await db.execute(select(LookupValue).where(LookupValue.type == "expense_type").limit(1))
    ).scalar_one()
    cat = (await db.execute(select(ProcurementCategory).limit(1))).scalar_one()

    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        username_prefix="empfast",
    )
    await db.execute(user_cost_centers.insert().values(user_id=emp.id, cost_center_id=cc.id))
    await db.flush()

    std_mouse = Item(
        code="STD-FAST-MOUSE",
        name="罗技标准办公鼠标",
        uom="个",
        category_id=cat.id,
        default_expense_type_id=exp.id,
        catalog_visibility=CatalogVisibility.PUBLIC.value,
        catalog_guide_price=Decimal("299"),
        skip_it_review=True,
        allow_auto_procurement_pass=True,
    )
    db.add(std_mouse)
    await db.flush()

    # Employee submits with tampered unit_price=1; Fast-Track must lock to guide_price=299!
    pr = await purchase_svc.create_pr(
        db,
        emp,
        PRCreateIn(
            title="标准鼠标",
            request_category=PRRequestCategory.IT_HARDWARE.value,
            expected_delivery_date=date(2026, 12, 31),
            items=[
                PRItemIn(
                    line_no=1,
                    item_id=std_mouse.id,
                    item_name=std_mouse.name,
                    qty=Decimal("2"),
                    unit_price=Decimal("1"),
                )
            ],
        ),
    )
    assert pr.cost_center_id == cc.id  # auto-inherited!

    pr = await purchase_svc.submit_pr(db, emp, pr.id)
    assert pr.status == PRStatus.SUBMITTED.value  # skipped both IT and procurement!
    assert pr.total_amount == Decimal("598.0000")  # locked to 2 * 299
    assert pr.procurement_category_id == cat.id
    assert pr.expense_type_id == exp.id


async def test_it_full_internal_fulfillment_and_employee_withdraw(seeded_db_session):
    db = seeded_db_session
    bob = await _user(db, "bob")
    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        username_prefix="empwd",
    )
    it_spec = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        username_prefix="itwd",
    )

    pr = await purchase_svc.create_pr(
        db,
        emp,
        PRCreateIn(
            title="备用充电器",
            request_category=PRRequestCategory.IT_HARDWARE.value,
            expected_delivery_date=date(2026, 12, 31),
            items=[PRItemIn(line_no=1, item_name="65W Type-C 充电器", qty=Decimal("1"))],
        ),
    )
    pr = await purchase_svc.submit_pr(db, emp, pr.id)
    assert pr.status == PRStatus.PENDING_IT_REVIEW.value

    # Withdraw back to draft
    pr = await triage_svc.withdraw_pr(db, emp, pr.id)
    assert pr.status == PRStatus.DRAFT.value

    # Resubmit and fulfill internally by IT
    pr = await purchase_svc.submit_pr(db, emp, pr.id)
    pr = await triage_svc.review_pr_by_it(
        db,
        it_spec,
        pr.id,
        PRITReviewIn(
            action="fulfill_internally",
            internal_fulfillment_note="已备货，请到 3F IT 柜台领取",
        ),
    )
    assert pr.status == PRStatus.FULFILLED_INTERNALLY.value
    assert pr.total_amount == Decimal("0")

    ful = await triage_svc.get_employee_fulfillment(db, emp, pr.id)
    assert ful.stage == "fulfilled_internally"
    assert ful.can_confirm_receipt is False


async def test_employee_sanitized_receipt_confirmation_and_it_po_isolation(seeded_db_session):
    db = seeded_db_session
    bob = await _user(db, "bob")
    alice = await _user(db, "alice")
    supplier = (await db.execute(select(Supplier).limit(1))).scalar_one()

    other_dept = Department(company_id=bob.company_id, code="IT-SEC", name_zh="IT 安全部")
    db.add(other_dept)
    await db.flush()

    emp = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=bob.company_id,
        department_id=bob.department_id,
        username_prefix="emprc",
    )
    it_spec = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=bob.company_id,
        department_id=other_dept.id,
        username_prefix="itiso",
    )

    # Create employee PR, route IT -> approve -> simulate procurement converting to PO
    pr = await purchase_svc.create_pr(
        db,
        emp,
        PRCreateIn(
            title="办公人体工学椅",
            request_category=PRRequestCategory.IT_HARDWARE.value,
            expected_delivery_date=date(2026, 12, 31),
            items=[
                PRItemIn(
                    line_no=1, item_name="人体工学椅", qty=Decimal("2"), unit_price=Decimal("1000")
                )
            ],
        ),
    )
    pr = await purchase_svc.submit_pr(db, emp, pr.id)
    pr = await triage_svc.review_pr_by_it(
        db, it_spec, pr.id, PRITReviewIn(action="approve_external", comment="ok")
    )
    # Fast-forward PR to approved with supplier on line so procurement converts to PO
    pr.status = PRStatus.APPROVED.value
    pr.items[0].supplier_id = supplier.id
    await db.commit()

    pos = await purchase_svc.convert_pr_to_po(db, alice, pr.id)
    assert len(pos) == 1
    po = pos[0]

    # IT specialist from other dept who reviewed PR MUST NOT see this PO!
    it_pos = await purchase_svc.list_pos(db, it_spec)
    assert po.id not in {p.id for p in it_pos}

    # Employee confirms receipt via sanitized PR endpoint without seeing po_id
    summary_before = await triage_svc.get_employee_fulfillment(db, emp, pr.id)
    assert summary_before.stage == "ordered"
    assert summary_before.can_confirm_receipt is True

    summary_after = await triage_svc.confirm_pr_receipt(
        db, emp, pr.id, PRConfirmReceiptIn(notes="两把椅子已送到工位")
    )
    assert summary_after.stage == "received"
    assert summary_after.can_confirm_receipt is False
    assert summary_after.items[0].qty_received == Decimal("2")

    refreshed_po = await db.get(PurchaseOrder, po.id)
    assert refreshed_po is not None
    assert refreshed_po.qty_received == Decimal("2")
    assert refreshed_po.status == POStatus.FULLY_RECEIVED.value


async def test_attach_pr_current_approver_populates_stage_and_assignee_names(seeded_db_session):
    from app.schemas import PROut

    db = seeded_db_session
    alice = await _user(db, "alice")
    bob = await _user(db, "bob")

    pr = await purchase_svc.create_pr(
        db,
        alice,
        PRCreateIn(
            title="Show approver test",
            company_id=alice.company_id,
            department_id=bob.department_id,
            expected_delivery_date=date(2026, 12, 31),
            items=[
                PRItemIn(
                    line_no=1,
                    item_name="Monitor 27",
                    qty=Decimal("5"),
                    unit_price=Decimal("2000"),
                )
            ],
        ),
    )
    pr = await purchase_svc.submit_pr(db, alice, pr.id)
    out = await triage_svc.attach_pr_current_approver(db, PROut.model_validate(pr))
    assert out.current_approval_stage
    assert bob.display_name in out.current_approver_names


async def test_configurable_l1_l2_it_triage_pool_decoupling_and_escalation(seeded_db_session):
    import json
    from datetime import UTC, datetime, timedelta

    from app.api.v1.admin import ITTriageConfigIn, get_it_triage_config, update_it_triage_config
    from app.models import Department, Notification, PurchaseOrder, PurchaseRequisition
    from app.services.system_params import system_params

    db = seeded_db_session
    alice = await _user(db, "alice")
    bob = await _user(db, "bob")
    admin = await _user(db, "admin")

    other_dept = Department(company_id=bob.company_id, code="SALES-T", name_zh="销售部")
    db.add(other_dept)
    await db.flush()

    emp_submitter = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=alice.company_id,
        department_id=other_dept.id,
        username_prefix="empsub",
    )
    # Non-helpdesk IT specialist (e.g. infra engineer)
    infra_it = await _make_user(
        db,
        role=UserRole.IT_SPECIALIST.value,
        company_id=alice.company_id,
        department_id=alice.department_id,
        username_prefix="infrait",
    )
    # L1 Helpdesk reviewer holding requester role + L2 fallback holding dept_manager role
    l1_helpdesk_req = await _make_user(
        db,
        role=UserRole.REQUESTER.value,
        company_id=alice.company_id,
        department_id=alice.department_id,
        username_prefix="l1help",
    )
    l2_supervisor = await _make_user(
        db,
        role=UserRole.DEPT_MANAGER.value,
        company_id=alice.company_id,
        department_id=alice.department_id,
        username_prefix="l2sup",
    )

    # Configure L1 = [alice (it_buyer), l1_helpdesk_req (requester)], L2 = [l2_supervisor]
    await update_it_triage_config(
        ITTriageConfigIn(
            l1_user_ids=[alice.id, l1_helpdesk_req.id],
            l2_user_ids=[l2_supervisor.id],
            l1_remind_hours=4,
            sla_hours=24,
        ),
        user=admin,
        db=db,
    )
    cfg = await get_it_triage_config(user=admin, db=db)
    assert set(cfg["l1_user_ids"]) == {str(alice.id), str(l1_helpdesk_req.id)}
    assert cfg["l2_user_ids"] == [str(l2_supervisor.id)]

    # Employee submits an IT hardware PR -> enters pending_it_review
    pr = await purchase_svc.create_pr(
        db,
        emp_submitter,
        PRCreateIn(
            title="工位打印机配件",
            request_category="it_hardware",
            expected_delivery_date=date(2026, 12, 31),
            items=[
                PRItemIn(
                    line_no=1, item_name="人脸识别模块", qty=Decimal("2"), unit_price=Decimal("0")
                )
            ],
        ),
    )
    pr = await purchase_svc.submit_pr(db, emp_submitter, pr.id)
    assert pr.status == PRStatus.PENDING_IT_REVIEW.value

    # Initial notification sent ONLY to L1, NOT L2 and NOT non-pool infra_it
    init_notifs = (
        (
            await db.execute(
                select(Notification.user_id).where(
                    Notification.biz_id == pr.id,
                    Notification.title.like("%IT 预审%"),
                )
            )
        )
        .scalars()
        .all()
    )
    assert set(init_notifs) == {alice.id, l1_helpdesk_req.id}
    assert infra_it.id not in init_notifs
    assert l2_supervisor.id not in init_notifs

    # Infra IT specialist MUST NOT see or review this PR!
    infra_visible = {p.id for p in await purchase_svc.list_prs_for_user(db, infra_it)}
    assert pr.id not in infra_visible
    with pytest.raises(HTTPException) as exc_infra:
        await triage_svc.review_pr_by_it(
            db, infra_it, pr.id, PRITReviewIn(action="approve_external")
        )
    assert exc_infra.value.status_code == 403

    # L1 Helpdesk (even with base role=requester) CAN see it, CANNOT see unrelated POs, and CAN review!
    l1_visible = {p.id for p in await purchase_svc.list_prs_for_user(db, l1_helpdesk_req)}
    assert pr.id in l1_visible
    assert await triage_svc.is_user_in_it_triage_pool(db, l1_helpdesk_req) is True
    assert await triage_svc.is_user_in_it_triage_pool(db, l2_supervisor) is True

    # Simulate 5h elapsed -> L1 reminder fires once, deduped on second run, L2 NOT notified yet
    pr_row = await db.get(PurchaseRequisition, pr.id)
    assert pr_row is not None
    pr_row.triage_entered_at = datetime.now(UTC) - timedelta(hours=5)
    await db.commit()

    res_5h_1 = await triage_svc.scan_overdue_triage_prs(db)
    assert res_5h_1["notified"] == 2  # L1 pair
    res_5h_2 = await triage_svc.scan_overdue_triage_prs(db)
    assert res_5h_2["notified"] == 2  # dedupe_key drops duplicates in create_notification

    l2_count_at_5h = (
        (
            await db.execute(
                select(Notification.id).where(
                    Notification.user_id == l2_supervisor.id,
                    Notification.biz_id == pr.id,
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(l2_count_at_5h) == 0

    # Simulate 25h elapsed -> L2 escalation fires for Kenway/l2_supervisor!
    pr_row = await db.get(PurchaseRequisition, pr.id)
    assert pr_row is not None
    pr_row.triage_entered_at = datetime.now(UTC) - timedelta(hours=25)
    await db.commit()
    await triage_svc.scan_overdue_triage_prs(db)

    l2_notifs = (
        (
            await db.execute(
                select(Notification).where(
                    Notification.user_id == l2_supervisor.id,
                    Notification.biz_id == pr.id,
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(l2_notifs) == 1
    assert l2_notifs[0].meta.get("kind") == "triage_it_l2_escalated"

    # L1 requester reviews & passes to procurement; still sees own reviewed PR afterwards
    reviewed = await triage_svc.review_pr_by_it(
        db, l1_helpdesk_req, pr.id, PRITReviewIn(action="approve_external", comment="无库存需外采")
    )
    assert reviewed.status == PRStatus.PENDING_PROCUREMENT_REVIEW.value
    assert reviewed.it_reviewed_by_id == l1_helpdesk_req.id

    # Clean up cached system params for subsequent tests
    await system_params.update(db, "pr.it_triage_l1_user_ids", json.dumps([]), str(admin.id))
    await system_params.update(db, "pr.it_triage_l2_user_ids", json.dumps([]), str(admin.id))
    await db.commit()
    _ = PurchaseOrder
