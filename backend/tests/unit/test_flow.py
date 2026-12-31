# pyright: reportUnknownParameterType=false, reportMissingParameterType=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnusedCallResult=false, reportPrivateUsage=false
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.db import new_uuid
from app.models import (
    Contract,
    ContractVersion,
    Document,
    PaymentRecord,
    PaymentSchedule,
    POItem,
    PurchaseOrder,
    PurchaseRequisition,
    ScheduleItemStatus,
    Shipment,
    Supplier,
    User,
)
from app.schemas import (
    ContractOut,
    POOut,
    PRCreateIn,
    PRItemIn,
    ShipmentItemQtyIn,
    ShipmentUpdate,
)
from app.services import flow as flow_svc
from app.services import purchase as purchase_svc


async def _get_user(db, username="alice"):
    return (await db.execute(select(User).where(User.username == username))).scalar_one()


async def _get_supplier(db):
    return (await db.execute(select(Supplier).order_by(Supplier.code).limit(1))).scalar_one()


def _pr_line(line_no: int, item_name: str, qty: str, unit_price: str, supplier_id) -> PRItemIn:
    return PRItemIn(
        line_no=line_no,
        item_name=item_name,
        qty=Decimal(qty),
        unit_price=Decimal(unit_price),
        supplier_id=supplier_id,
        uom="EA",
    )


async def _create_confirmed_po(
    db,
    username: str = "alice",
    *,
    title: str = "Flow PR",
    items: list[PRItemIn] | None = None,
):
    user = await _get_user(db, username)
    supplier = await _get_supplier(db)
    payload = PRCreateIn(
        expected_delivery_date=date(2026, 12, 31),
        title=title,
        business_reason="Flow testing",
        currency="CNY",
        items=items
        or [
            _pr_line(1, "Widget", "6", "100", supplier.id),
            _pr_line(2, "Cable", "4", "50", supplier.id),
        ],
    )
    pr = await purchase_svc.create_pr(db, user, payload)
    pr.status = "approved"
    await db.commit()
    po = (await purchase_svc.convert_pr_to_po(db, user, pr.id))[0]
    return user, supplier, pr, po


async def _create_document(db, user: User, suffix: str = "1") -> Document:
    document = Document(
        id=new_uuid(),
        storage_key=f"invoices/{suffix}-{uuid4().hex}",
        storage_backend="local",
        original_filename=f"invoice-{suffix}.pdf",
        content_type="application/pdf",
        file_size=1024,
        content_hash=f"hash-{suffix}-{uuid4().hex}",
        doc_category="invoice",
        uploaded_by_id=user.id,
    )
    db.add(document)
    await db.flush()
    return document


async def test_next_pr_number_returns_sequential(seeded_db_session):
    db = seeded_db_session
    year = datetime.now(UTC).year
    number = await purchase_svc._next_pr_number(db)
    assert number.startswith(f"PR-{year}-")
    seq = int(number.split("-")[-1])
    assert seq >= 1


async def test_next_pr_number_increments(seeded_db_session):
    db = seeded_db_session
    user = await _get_user(db)
    n1 = await purchase_svc._next_pr_number(db)
    pr = PurchaseRequisition(
        pr_number=n1,
        title="test",
        business_reason="test",
        status="draft",
        requester_id=user.id,
        company_id=user.company_id,
        department_id=user.department_id,
        currency="CNY",
        total_amount=Decimal("100"),
    )
    db.add(pr)
    await db.flush()
    n2 = await purchase_svc._next_pr_number(db)
    assert int(n2.split("-")[-1]) == int(n1.split("-")[-1]) + 1


async def test_next_po_number_increments(seeded_db_session):
    db = seeded_db_session
    user = await _get_user(db)
    supplier = await _get_supplier(db)
    n1 = await purchase_svc._next_po_number(db)
    pr = PurchaseRequisition(
        pr_number=f"PR-FLOW-{n1}",
        title="test",
        business_reason="test",
        status="draft",
        requester_id=user.id,
        company_id=user.company_id,
        department_id=user.department_id,
        currency="CNY",
        total_amount=Decimal("100"),
    )
    db.add(pr)
    await db.flush()
    po = PurchaseOrder(
        po_number=n1,
        pr_id=pr.id,
        supplier_id=supplier.id,
        company_id=user.company_id,
        status="confirmed",
        currency="CNY",
        total_amount=Decimal("100"),
        amount_paid=Decimal("0"),
        created_by_id=user.id,
    )
    db.add(po)
    await db.flush()
    n2 = await purchase_svc._next_po_number(db)
    assert int(n2.split("-")[-1]) == int(n1.split("-")[-1]) + 1


def test_compute_line_amount():
    assert purchase_svc._compute_line_amount(Decimal("3"), Decimal("20")) == Decimal("60.0000")
    assert purchase_svc._compute_line_amount(Decimal("1"), Decimal("19.9999")) == Decimal("19.9999")


async def test_po_progress(seeded_db_session):
    db = seeded_db_session
    user = await _get_user(db)
    supplier = await _get_supplier(db)
    year = datetime.now(UTC).year
    pr = PurchaseRequisition(
        pr_number=f"PR-{year}-PROG",
        title="test",
        business_reason="test",
        status="draft",
        requester_id=user.id,
        company_id=user.company_id,
        department_id=user.department_id,
        currency="CNY",
        total_amount=Decimal("200"),
    )
    db.add(pr)
    await db.flush()
    po = PurchaseOrder(
        po_number=f"PO-{year}-PROG",
        pr_id=pr.id,
        supplier_id=supplier.id,
        company_id=user.company_id,
        status="confirmed",
        currency="CNY",
        total_amount=Decimal("200"),
        amount_paid=Decimal("50"),
        created_by_id=user.id,
    )
    db.add(po)
    await db.flush()
    db.add_all(
        [
            POItem(
                po_id=po.id,
                line_no=1,
                item_name="L1",
                specification="S1",
                qty=Decimal("4"),
                qty_received=Decimal("2"),
                qty_invoiced=Decimal("1"),
                uom="EA",
                unit_price=Decimal("20"),
                amount=Decimal("80"),
            ),
            POItem(
                po_id=po.id,
                line_no=2,
                item_name="L2",
                specification="S2",
                qty=Decimal("6"),
                qty_received=Decimal("6"),
                qty_invoiced=Decimal("3"),
                uom="EA",
                unit_price=Decimal("20"),
                amount=Decimal("120"),
            ),
        ]
    )
    await db.flush()

    progress = await flow_svc.po_progress(db, po.id)
    assert progress["po_number"] == po.po_number
    assert float(progress["pct_received"]) == 80.0
    assert float(progress["pct_paid"]) == 25.0


async def test_create_contract_creates_contract_from_po(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)

    contract = await flow_svc.create_contract(
        db,
        user,
        po.id,
        title="Hardware Contract",
        total_amount=Decimal("800.00"),
        signed_date=date(2026, 4, 1),
        effective_date=date(2026, 4, 2),
        expiry_date=date(2027, 4, 1),
        notes="Annual support",
    )

    assert contract.po_id == po.id
    assert contract.supplier_id == supplier.id
    assert contract.currency == po.currency
    assert contract.total_amount == Decimal("800.00")
    today = datetime.now(UTC).date()
    expected_prefix = f"ACME{today.year:04d}{today.month:02d}{today.day:02d}"
    assert contract.contract_number.startswith(expected_prefix)
    assert contract.notes == "Annual support"
    version = (
        await db.execute(select(ContractVersion).where(ContractVersion.contract_id == contract.id))
    ).scalar_one()
    assert version.version_number == 1
    assert version.change_type == "created"
    assert version.snapshot_json["contract_number"] == contract.contract_number


async def test_create_contract_increments_contract_numbers(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="Contract PO 1")
    _user2, _supplier2, _pr2, po2 = await _create_confirmed_po(db, title="Contract PO 2")

    c1 = await flow_svc.create_contract(db, user, po1.id, title="C1", total_amount=Decimal("10"))
    c2 = await flow_svc.create_contract(db, user, po2.id, title="C2", total_amount=Decimal("20"))

    assert c1.contract_number[:-3] == c2.contract_number[:-3]
    assert int(c2.contract_number[-3:]) == int(c1.contract_number[-3:]) + 1


async def test_create_contract_accepts_custom_contract_number(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    contract = await flow_svc.create_contract(
        db,
        user,
        po.id,
        title="Custom numbered",
        total_amount=Decimal("500"),
        contract_number="CUSTOM-2026-001",
    )

    assert contract.contract_number == "CUSTOM-2026-001"


async def test_create_contract_rejects_duplicate_custom_number(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="DupTest1")
    _u2, _s2, _pr2, po2 = await _create_confirmed_po(db, title="DupTest2")

    await flow_svc.create_contract(
        db, user, po1.id, title="first", total_amount=Decimal("1"), contract_number="DUP-001"
    )

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_contract(
            db,
            user,
            po2.id,
            title="second",
            total_amount=Decimal("1"),
            contract_number="DUP-001",
        )

    assert exc.value.status_code == 409
    assert exc.value.detail == "contract.number_duplicate"


async def test_suggest_contract_number_uses_default_acme_prefix_when_unset(seeded_db_session):
    db = seeded_db_session
    today = datetime.now(UTC).date()
    expected_prefix = f"ACME{today.year:04d}{today.month:02d}{today.day:02d}"

    suggested = await flow_svc.suggest_contract_number(db)

    assert suggested.startswith(expected_prefix)
    assert len(suggested) == len(expected_prefix) + 3
    assert suggested[-3:].isdigit()


@pytest.mark.xfail(reason="system_params monkeypatch fragile across session reuse")
@pytest.mark.xfail(reason="monkeypatch on system_params class method is fragile")
async def test_suggest_contract_number_honors_system_parameter_prefix(
    seeded_db_session, monkeypatch
):
    from app.services.system_params import system_params

    async def _fake_get(_self, _session, key, default=None):
        if key == "contract.number_prefix":
            return "TEST-2026-"
        return default

    monkeypatch.setattr(type(system_params), "get", _fake_get)

    suggested = await flow_svc.suggest_contract_number(seeded_db_session)

    assert suggested.startswith("TEST-2026-")
    assert suggested[-3:].isdigit()


async def test_create_contract_raises_for_missing_po(seeded_db_session):
    db = seeded_db_session
    user = await _get_user(db)

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_contract(
            db, user, uuid4(), title="Missing", total_amount=Decimal("1")
        )

    assert exc.value.status_code == 404
    assert exc.value.detail == "po.not_found"


async def test_list_contracts_returns_all_when_unfiltered(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="All Contracts 1")
    _user2, _supplier2, _pr2, po2 = await _create_confirmed_po(db, title="All Contracts 2")
    c1 = await flow_svc.create_contract(
        db, user, po1.id, title="Contract A", total_amount=Decimal("10")
    )
    c2 = await flow_svc.create_contract(
        db, user, po2.id, title="Contract B", total_amount=Decimal("20")
    )

    contracts = await flow_svc.list_contracts(db)

    assert {contract.id for contract in contracts} >= {c1.id, c2.id}


async def test_list_contracts_filters_by_po_id(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="Filtered Contract 1")
    _user2, _supplier2, _pr2, po2 = await _create_confirmed_po(db, title="Filtered Contract 2")
    c1 = await flow_svc.create_contract(db, user, po1.id, title="Keep", total_amount=Decimal("10"))
    await flow_svc.create_contract(db, user, po2.id, title="Skip", total_amount=Decimal("20"))

    contracts = await flow_svc.list_contracts(db, po_id=po1.id)

    assert [contract.id for contract in contracts] == [c1.id]


async def test_link_po_contract_idempotent(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Link test", total_amount=Decimal("100")
    )

    link1 = await flow_svc.link_po_contract(db, user, po.id, contract.id)
    link2 = await flow_svc.link_po_contract(db, user, po.id, contract.id)

    assert link1.po_id == link2.po_id == po.id
    assert link1.contract_id == link2.contract_id == contract.id


async def test_link_po_contract_second_po(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="PO A")
    _u, _s, _pr2, po2 = await _create_confirmed_po(db, title="PO B")
    contract = await flow_svc.create_contract(
        db, user, po1.id, title="Shared", total_amount=Decimal("500")
    )

    await flow_svc.link_po_contract(db, user, po2.id, contract.id)

    linked_pos = await flow_svc.list_linked_pos(db, contract.id)
    po_ids = {p.id for p in linked_pos}
    assert po1.id in po_ids
    assert po2.id in po_ids


async def test_list_contracts_for_po_via_link_table(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="Main PO")
    _u, _s, _pr2, po2 = await _create_confirmed_po(db, title="Other PO")
    c_main = await flow_svc.create_contract(
        db, user, po1.id, title="Main contract", total_amount=Decimal("100")
    )
    c_other = await flow_svc.create_contract(
        db, user, po2.id, title="Other contract", total_amount=Decimal("200")
    )
    await flow_svc.link_po_contract(db, user, po1.id, c_other.id)

    contracts = await flow_svc.list_contracts(db, po_id=po1.id)
    ids = {c.id for c in contracts}

    assert c_main.id in ids
    assert c_other.id in ids


async def test_unlink_po_contract_blocks_last_primary_link(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Only link", total_amount=Decimal("100")
    )

    with pytest.raises(HTTPException) as exc:
        await flow_svc.unlink_po_contract(db, user, po.id, contract.id)

    assert exc.value.status_code == 409
    assert exc.value.detail == "po_contract_link.cannot_unlink_primary"


async def test_link_po_contract_rejects_currency_mismatch(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="PO A")
    _u, _s, _pr2, po2 = await _create_confirmed_po(db, title="PO B")
    contract = await flow_svc.create_contract(
        db, user, po1.id, title="Shared", total_amount=Decimal("100")
    )

    po2.currency = "USD"
    await db.commit()

    with pytest.raises(HTTPException) as exc:
        await flow_svc.link_po_contract(db, user, po2.id, contract.id)

    assert exc.value.status_code == 409
    assert exc.value.detail == "po_contract_link.currency_mismatch"


async def test_link_po_contract_rejects_supplier_mismatch(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr1, po1 = await _create_confirmed_po(db, title="PO A")
    _u, _s, _pr2, po2 = await _create_confirmed_po(db, title="PO B")
    contract = await flow_svc.create_contract(
        db, user, po1.id, title="Shared", total_amount=Decimal("100")
    )

    other_supplier = Supplier(
        code=f"SUP-{uuid4().hex[:8]}",
        name="Alt Supplier",
        payee_name="Alt Supplier",
        payee_bank="Bank",
        payee_bank_account="1234567890",
        tax_number="TAX-ALT",
    )
    db.add(other_supplier)
    await db.flush()
    assert other_supplier.id != supplier.id
    po2.supplier_id = other_supplier.id
    await db.commit()

    with pytest.raises(HTTPException) as exc:
        await flow_svc.link_po_contract(db, user, po2.id, contract.id)

    assert exc.value.status_code == 409
    assert exc.value.detail == "po_contract_link.supplier_mismatch"


async def test_unlink_po_contract_succeeds_when_other_links_exist(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="PO A")
    _u, _s, _pr2, po2 = await _create_confirmed_po(db, title="PO B")
    contract = await flow_svc.create_contract(
        db, user, po1.id, title="Shared", total_amount=Decimal("100")
    )
    await flow_svc.link_po_contract(db, user, po2.id, contract.id)

    await flow_svc.unlink_po_contract(db, user, po2.id, contract.id)

    linked_pos = await flow_svc.list_linked_pos(db, contract.id)
    po_ids = {p.id for p in linked_pos}
    assert po1.id in po_ids
    assert po2.id not in po_ids


async def test_unlink_po_contract_blocks_when_payments_exist(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="PO A")
    _u, _s, _pr2, po2 = await _create_confirmed_po(db, title="PO B")
    contract = await flow_svc.create_contract(
        db, user, po1.id, title="Shared", total_amount=Decimal("100")
    )
    await flow_svc.link_po_contract(db, user, po2.id, contract.id)

    await flow_svc.create_payment(
        db,
        user,
        po2.id,
        amount=Decimal("50"),
        contract_id=contract.id,
        payment_date=date(2026, 4, 25),
    )

    with pytest.raises(HTTPException) as exc:
        await flow_svc.unlink_po_contract(db, user, po2.id, contract.id)

    assert exc.value.status_code == 409
    assert exc.value.detail == "po_contract_link.has_payments"


async def test_create_payment_blocks_contract_schedule_on_secondary_po(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr1, po1 = await _create_confirmed_po(db, title="PO A")
    _u, _s, _pr2, po2 = await _create_confirmed_po(db, title="PO B")
    contract = await flow_svc.create_contract(
        db, user, po1.id, title="Shared", total_amount=Decimal("100")
    )
    await flow_svc.link_po_contract(db, user, po2.id, contract.id)

    schedule = PaymentSchedule(
        contract_id=contract.id,
        installment_no=1,
        label="First payment",
        planned_amount=Decimal("40"),
        status=ScheduleItemStatus.PLANNED.value,
    )
    db.add(schedule)
    await db.commit()

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_payment(
            db,
            user,
            po2.id,
            amount=Decimal("40"),
            contract_id=contract.id,
            schedule_item_id=schedule.id,
            payment_date=date(2026, 4, 25),
        )

    assert exc.value.status_code == 409
    assert exc.value.detail == "payment.schedule_requires_primary_po"


async def test_update_contract_modifies_fields_and_creates_new_version(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Original", total_amount=Decimal("500")
    )
    original_version = contract.current_version

    updated = await flow_svc.update_contract(
        db,
        user,
        contract.id,
        {
            "title": "Revised Title",
            "total_amount": Decimal("750.00"),
            "change_reason": "Price renegotiation",
        },
    )

    assert updated.title == "Revised Title"
    assert updated.total_amount == Decimal("750.00")
    assert updated.current_version == original_version + 1
    versions = list(
        (
            await db.execute(
                select(ContractVersion).where(ContractVersion.contract_id == contract.id)
            )
        )
        .scalars()
        .all()
    )
    assert len(versions) == 2
    latest = next(v for v in versions if v.version_number == original_version + 1)
    assert latest.change_type == "updated"
    assert latest.change_reason == "Price renegotiation"


async def test_update_contract_noop_when_no_fields_change(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Same", total_amount=Decimal("100")
    )
    before_version = contract.current_version

    result = await flow_svc.update_contract(db, user, contract.id, {})

    assert result.current_version == before_version


async def test_update_contract_rejects_terminated_status(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Lock", total_amount=Decimal("100")
    )
    await flow_svc.transition_contract_status(db, user, contract.id, "terminated", reason="test")

    with pytest.raises(HTTPException) as exc_info:
        await flow_svc.update_contract(db, user, contract.id, {"title": "Should fail"})

    assert exc_info.value.status_code == 409
    assert "not_editable" in str(exc_info.value.detail)


async def test_transition_contract_status_allows_active_to_terminated(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Transition", total_amount=Decimal("100")
    )

    result = await flow_svc.transition_contract_status(
        db, user, contract.id, "terminated", reason="customer request"
    )

    assert result.status == "terminated"
    version = (
        (
            await db.execute(
                select(ContractVersion)
                .where(ContractVersion.contract_id == contract.id)
                .order_by(ContractVersion.version_number.desc())
            )
        )
        .scalars()
        .first()
    )
    assert version.change_type == "terminated"
    assert version.change_reason == "customer request"


async def test_transition_contract_status_blocks_invalid_transition(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Invalid", total_amount=Decimal("100")
    )
    await flow_svc.transition_contract_status(db, user, contract.id, "terminated", reason="a")

    with pytest.raises(HTTPException) as exc_info:
        await flow_svc.transition_contract_status(db, user, contract.id, "active")

    assert exc_info.value.status_code == 409


async def test_delete_contract_removes_contract_and_versions(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Delete me", total_amount=Decimal("100")
    )
    contract_id = contract.id

    await flow_svc.delete_contract(db, user, contract_id)

    remaining = (
        await db.execute(select(Contract).where(Contract.id == contract_id))
    ).scalar_one_or_none()
    assert remaining is None


async def test_create_shipment_creates_items_and_moves_po_to_shipped(seeded_db_session):
    """Shipping is not receiving: a batch moves the order to `shipped` only."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[
            {
                "po_item_id": po.items[0].id,
                "qty_shipped": Decimal("3"),
            },
            {"po_item_id": po.items[1].id, "qty_shipped": Decimal("1")},
        ],
        carrier="DHL",
        tracking_number="TRK-001",
        expected_date=date(2026, 4, 10),
    )

    refreshed_po = await purchase_svc.get_po(db, po.id)
    assert shipment.po_id == po.id
    assert shipment.batch_no == 1
    assert shipment.is_default is True
    assert shipment.status == "in_transit"
    assert len(shipment.items) == 2
    assert shipment.items[0].qty_shipped == Decimal("3.0000")
    # Nothing has been accepted yet, so no line counts as received.
    assert shipment.items[0].qty_received == Decimal("0.0000")
    assert refreshed_po.items[0].qty_received == Decimal("0")
    assert refreshed_po.items[1].qty_received == Decimal("0")
    assert refreshed_po.qty_received == Decimal("0")
    assert refreshed_po.status == "shipped"


async def test_receipts_take_po_from_shipped_to_received(seeded_db_session):
    """The full path: ship everything, then accept it in two passes."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[
            {"po_item_id": po.items[0].id, "qty_shipped": po.items[0].qty},
            {"po_item_id": po.items[1].id, "qty_shipped": po.items[1].qty},
        ],
        actual_date=date(2026, 4, 11),
    )
    assert shipment.status == "arrived"
    shipped_po = await purchase_svc.get_po(db, po.id)
    assert shipped_po.status == "shipped"
    assert shipped_po.qty_received == Decimal("0")

    # First pass: part of the first line only.
    await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [{"po_item_id": po.items[0].id, "qty": Decimal("2"), "shipment_id": shipment.id}],
    )
    partial_po = await purchase_svc.get_po(db, po.id)
    assert partial_po.status == "partially_received"
    assert partial_po.items[0].qty_received == Decimal("2")

    # Second pass: the rest of line 1 and all of line 2.
    await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [
            {"po_item_id": po.items[0].id, "qty": Decimal("4")},
            {"po_item_id": po.items[1].id, "qty": Decimal("4")},
        ],
    )
    done_po = await purchase_svc.get_po(db, po.id)
    assert done_po.status == "fully_received"
    assert done_po.qty_received == Decimal("10")


async def test_create_shipment_increments_batch_number(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    s1 = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("1")}],
    )
    s2 = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[{"po_item_id": po.items[1].id, "qty_shipped": Decimal("1")}],
    )

    assert s1.shipment_number.endswith("-S01")
    assert s2.shipment_number.endswith("-S02")
    assert s2.batch_no == 2
    assert s2.is_default is False


async def test_create_shipment_raises_for_invalid_po_item(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_shipment(
            db,
            user,
            po.id,
            items_in=[{"po_item_id": uuid4(), "qty_shipped": Decimal("1")}],
        )

    assert exc.value.status_code == 422
    assert exc.value.detail == "shipment.invalid_po_item"


async def test_create_shipment_raises_for_missing_po(seeded_db_session):
    db = seeded_db_session
    user = await _get_user(db)

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_shipment(
            db,
            user,
            uuid4(),
            items_in=[{"po_item_id": uuid4(), "qty_shipped": Decimal("1")}],
        )

    assert exc.value.status_code == 404
    assert exc.value.detail == "po.not_found"


async def test_create_shipment_accepts_optional_contract_link(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Shipment-linkable contract", total_amount=Decimal("1000")
    )

    shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("1")}],
        contract_id=contract.id,
    )

    assert shipment.contract_id == contract.id


async def test_create_shipment_rejects_unknown_contract(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_shipment(
            db,
            user,
            po.id,
            items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("1")}],
            contract_id=uuid4(),
        )

    assert exc.value.status_code == 404
    assert exc.value.detail == "contract.not_found"


async def test_list_shipments_by_contract_returns_direct_and_po_linked(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Contract-filter test", total_amount=Decimal("1000")
    )

    direct_shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("1")}],
        contract_id=contract.id,
    )
    po_only_shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[{"po_item_id": po.items[1].id, "qty_shipped": Decimal("1")}],
    )

    shipments = await flow_svc.list_shipments(db, contract_id=contract.id)
    ids = {s.id for s in shipments}

    assert direct_shipment.id in ids
    assert po_only_shipment.id in ids, (
        "shipments on a PO that is the contract's legacy po_id must appear "
        "in the contract-filtered list, mirroring the v0.9.18 PaymentSchedule "
        "union pattern"
    )


async def test_create_payment_creates_pending_record_without_updating_po_amount_paid(
    seeded_db_session,
):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Pay test", total_amount=Decimal("1000")
    )

    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("300"),
        contract_id=contract.id,
        due_date=date(2026, 4, 20),
        notes="Pending payment",
    )

    refreshed_po = await purchase_svc.get_po(db, po.id)
    assert payment.payment_number.endswith("-P01")
    assert payment.installment_no == 1
    assert payment.status == "pending"
    assert payment.payment_date is None
    assert payment.currency == po.currency
    assert payment.contract_id == contract.id
    assert refreshed_po.amount_paid == Decimal("0")


async def test_create_payment_with_payment_date_updates_po_amount_paid(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Pay test", total_amount=Decimal("1000")
    )

    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("450"),
        contract_id=contract.id,
        payment_date=date(2026, 4, 21),
        transaction_ref="TX-100",
    )

    refreshed_po = await purchase_svc.get_po(db, po.id)
    assert payment.status == "confirmed"
    assert payment.payment_date == date(2026, 4, 21)
    assert payment.contract_id == contract.id
    assert refreshed_po.amount_paid == Decimal("450")


async def test_create_payment_increments_installment_number(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Pay test", total_amount=Decimal("1000")
    )

    p1 = await flow_svc.create_payment(
        db, user, po.id, amount=Decimal("100"), contract_id=contract.id
    )
    p2 = await flow_svc.create_payment(
        db, user, po.id, amount=Decimal("200"), contract_id=contract.id
    )

    assert p1.installment_no == 1
    assert p2.installment_no == 2
    assert p2.payment_number.endswith("-P02")


async def test_create_payment_raises_for_missing_po(seeded_db_session):
    db = seeded_db_session
    user = await _get_user(db)

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_payment(db, user, uuid4(), amount=Decimal("1"), contract_id=uuid4())

    assert exc.value.status_code == 404
    assert exc.value.detail == "po.not_found"


async def test_create_payment_rejects_contract_not_belonging_to_po(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po_a = await _create_confirmed_po(db, title="PO A")
    _u, _s, _pr2, po_b = await _create_confirmed_po(db, title="PO B")
    contract_b = await flow_svc.create_contract(
        db, user, po_b.id, title="Belongs to PO B", total_amount=Decimal("500")
    )

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_payment(
            db, user, po_a.id, amount=Decimal("100"), contract_id=contract_b.id
        )

    assert exc.value.status_code == 409
    assert exc.value.detail == "payment.contract_po_mismatch"


async def test_update_payment_adjusts_po_amount_paid(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Pay test", total_amount=Decimal("1000")
    )
    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("200"),
        contract_id=contract.id,
        payment_date=date(2026, 4, 22),
    )

    po_before = await purchase_svc.get_po(db, po.id)
    assert po_before.amount_paid == Decimal("200")

    await flow_svc.update_payment(db, user, payment.id, {"amount": Decimal("250")})

    po_after = await purchase_svc.get_po(db, po.id)
    assert po_after.amount_paid == Decimal("250")


async def test_delete_payment_blocks_non_writer_for_confirmed_records(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    non_writer = await _get_user(db, "bob")
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Pay test", total_amount=Decimal("1000")
    )
    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("300"),
        contract_id=contract.id,
        payment_date=date(2026, 4, 22),
    )

    with pytest.raises(HTTPException) as exc:
        await flow_svc.delete_payment(db, non_writer, payment.id)

    assert exc.value.status_code == 409
    assert exc.value.detail == "payment.cannot_delete_confirmed"


async def test_delete_payment_removes_pending_records(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Pay test", total_amount=Decimal("1000")
    )
    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("300"),
        contract_id=contract.id,
        due_date=date(2026, 4, 25),
    )

    await flow_svc.delete_payment(db, user, payment.id)

    remaining = (
        await db.execute(select(PaymentRecord).where(PaymentRecord.id == payment.id))
    ).scalar_one_or_none()
    assert remaining is None


async def test_delete_payment_writer_can_remove_confirmed_and_recalculates_amount_paid(
    seeded_db_session,
):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Dup pay test", total_amount=Decimal("1000")
    )
    duplicate = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("300"),
        contract_id=contract.id,
        payment_date=date(2026, 4, 22),
    )
    await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("200"),
        contract_id=contract.id,
        payment_date=date(2026, 4, 23),
    )
    po.amount_paid = Decimal("999")
    await db.commit()

    await flow_svc.delete_payment(db, user, duplicate.id)

    remaining = (
        await db.execute(select(PaymentRecord).where(PaymentRecord.id == duplicate.id))
    ).scalar_one_or_none()
    assert remaining is None
    po_after = await purchase_svc.get_po(db, po.id)
    assert Decimal(str(po_after.amount_paid)) == Decimal("200")


async def test_update_payment_can_retroactively_set_contract(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Backfill link", total_amount=Decimal("1000")
    )
    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("300"),
        contract_id=contract.id,
        due_date=date(2026, 4, 25),
    )
    payment.contract_id = None
    await db.flush()

    updated = await flow_svc.update_payment(db, user, payment.id, {"contract_id": contract.id})

    assert updated.contract_id == contract.id


async def test_update_payment_rejects_contract_from_different_po(seeded_db_session):
    db = seeded_db_session
    user, _s, _pr, po_a = await _create_confirmed_po(db, title="A")
    _u, _s2, _pr2, po_b = await _create_confirmed_po(db, title="B")
    contract_a = await flow_svc.create_contract(
        db, user, po_a.id, title="Belongs to A", total_amount=Decimal("100")
    )
    contract_b = await flow_svc.create_contract(
        db, user, po_b.id, title="Belongs to B", total_amount=Decimal("100")
    )
    payment = await flow_svc.create_payment(
        db,
        user,
        po_a.id,
        amount=Decimal("50"),
        contract_id=contract_a.id,
    )

    with pytest.raises(HTTPException) as exc:
        await flow_svc.update_payment(db, user, payment.id, {"contract_id": contract_b.id})

    assert exc.value.status_code == 409
    assert exc.value.detail == "payment.contract_po_mismatch"


async def test_update_payment_clearing_contract_id_rejected(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Nullify", total_amount=Decimal("100")
    )
    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("50"),
        contract_id=contract.id,
    )

    with pytest.raises(HTTPException) as exc:
        await flow_svc.update_payment(db, user, payment.id, {"contract_id": None})

    assert exc.value.status_code == 400
    assert exc.value.detail == "payment.contract_required"


async def test_create_invoice_creates_invoice_lines_and_attachments(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    document = await _create_document(db, user)

    invoice, validations = await flow_svc.create_invoice(
        db,
        user,
        supplier_id=supplier.id,
        invoice_number="INV-001",
        invoice_date=date(2026, 4, 15),
        lines_in=[
            {
                "po_item_id": po.items[0].id,
                "item_name": po.items[0].item_name,
                "qty": Decimal("2"),
                "unit_price": po.items[0].unit_price,
                "tax_amount": Decimal("10"),
            },
            {
                "line_type": "freight",
                "item_name": "Freight",
                "qty": Decimal("1"),
                "unit_price": Decimal("50"),
                "tax_amount": Decimal("5"),
            },
        ],
        attachment_document_ids=[document.id],
        tax_number="TAX-1",
    )

    refreshed_po = await purchase_svc.get_po(db, po.id)
    assert invoice.invoice_number == "INV-001"
    assert invoice.currency == po.currency
    assert invoice.status == "matched"
    assert invoice.is_fully_matched is True
    assert invoice.subtotal == Decimal("250.0000")
    assert invoice.tax_amount == Decimal("15.0000")
    assert invoice.total_amount == Decimal("265.0000")
    assert len(invoice.lines) == 2
    assert len(invoice.attachments) == 1
    assert invoice.attachments[0].document_id == document.id
    assert validations[0]["severity"] == "ok"
    assert validations[1]["po_item_id"] is None
    assert refreshed_po.items[0].qty_invoiced == Decimal("2")
    assert refreshed_po.amount_invoiced == Decimal("200.0000")


async def test_create_invoice_warns_when_line_exceeds_po_remaining(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    document = await _create_document(db, user, "warn")

    invoice, validations = await flow_svc.create_invoice(
        db,
        user,
        supplier_id=supplier.id,
        invoice_number="INV-WARN",
        invoice_date=date(2026, 4, 16),
        lines_in=[
            {
                "po_item_id": po.items[0].id,
                "item_name": po.items[0].item_name,
                "qty": po.items[0].qty + Decimal("1"),
                "unit_price": po.items[0].unit_price,
            }
        ],
        attachment_document_ids=[document.id],
    )

    assert invoice.status == "pending_match"
    assert invoice.is_fully_matched is False
    assert validations[0]["severity"] == "warn"
    assert validations[0]["message"] == "exceeds_po_remaining"


async def test_create_invoice_requires_attachments(seeded_db_session):
    db = seeded_db_session
    _user, supplier, _pr, po = await _create_confirmed_po(db)
    user = await _get_user(db)

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_invoice(
            db,
            user,
            supplier_id=supplier.id,
            invoice_number="INV-NO-DOC",
            invoice_date=date(2026, 4, 17),
            lines_in=[
                {
                    "po_item_id": po.items[0].id,
                    "item_name": po.items[0].item_name,
                    "qty": Decimal("1"),
                    "unit_price": po.items[0].unit_price,
                }
            ],
            attachment_document_ids=[],
        )

    assert exc.value.status_code == 422
    assert exc.value.detail == "invoice.attachments_required"


async def test_create_invoice_raises_for_missing_document(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_invoice(
            db,
            user,
            supplier_id=supplier.id,
            invoice_number="INV-BAD-DOC",
            invoice_date=date(2026, 4, 18),
            lines_in=[
                {
                    "po_item_id": po.items[0].id,
                    "item_name": po.items[0].item_name,
                    "qty": Decimal("1"),
                    "unit_price": po.items[0].unit_price,
                }
            ],
            attachment_document_ids=[uuid4()],
        )

    assert exc.value.status_code == 404
    assert exc.value.detail == "invoice.attachment_document_not_found"


async def test_create_invoice_raises_for_missing_supplier(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    document = await _create_document(db, user, "missing-supplier")

    with pytest.raises(HTTPException) as exc:
        await flow_svc.create_invoice(
            db,
            user,
            supplier_id=uuid4(),
            invoice_number="INV-BAD-SUP",
            invoice_date=date(2026, 4, 19),
            lines_in=[
                {
                    "po_item_id": po.items[0].id,
                    "item_name": po.items[0].item_name,
                    "qty": Decimal("1"),
                    "unit_price": po.items[0].unit_price,
                }
            ],
            attachment_document_ids=[document.id],
        )

    assert exc.value.status_code == 404
    assert exc.value.detail == "supplier.not_found"


async def test_match_invoice_line_updates_po_qty_invoiced(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    document = await _create_document(db, user, "match-test")

    invoice, _ = await flow_svc.create_invoice(
        db,
        user,
        supplier_id=supplier.id,
        invoice_number="INV-MATCH-001",
        invoice_date=date(2026, 5, 1),
        lines_in=[
            {
                "po_item_id": None,
                "item_name": "Widget",
                "qty": Decimal("3"),
                "unit_price": Decimal("100"),
            }
        ],
        attachment_document_ids=[document.id],
    )

    line = invoice.lines[0]
    assert line.po_item_id is None

    await flow_svc.match_invoice_line(db, user, invoice.id, line.id, po.items[0].id)

    await db.refresh(po.items[0])
    assert po.items[0].qty_invoiced == Decimal("3")

    await db.refresh(invoice)
    assert invoice.status == "matched"
    assert invoice.is_fully_matched is True


async def test_unmatch_invoice_line_decrements_qty_invoiced(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    document = await _create_document(db, user, "unmatch-test")

    invoice, _ = await flow_svc.create_invoice(
        db,
        user,
        supplier_id=supplier.id,
        invoice_number="INV-UNMATCH-001",
        invoice_date=date(2026, 5, 2),
        lines_in=[
            {
                "po_item_id": po.items[0].id,
                "item_name": "Widget",
                "qty": Decimal("2"),
                "unit_price": Decimal("100"),
            }
        ],
        attachment_document_ids=[document.id],
    )

    await db.refresh(po.items[0])
    assert po.items[0].qty_invoiced == Decimal("2")

    line = invoice.lines[0]
    await flow_svc.match_invoice_line(db, user, invoice.id, line.id, None)

    await db.refresh(po.items[0])
    assert po.items[0].qty_invoiced == Decimal("0")

    await db.refresh(invoice)
    assert invoice.status == "pending_match"
    assert invoice.is_fully_matched is False


async def test_delete_invoice_removes_record(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    document = await _create_document(db, user, "del-test")

    invoice, _ = await flow_svc.create_invoice(
        db,
        user,
        supplier_id=supplier.id,
        invoice_number="INV-DEL-001",
        invoice_date=date(2026, 5, 3),
        lines_in=[
            {
                "po_item_id": po.items[0].id,
                "item_name": "Widget",
                "qty": Decimal("1"),
                "unit_price": Decimal("100"),
            }
        ],
        attachment_document_ids=[document.id],
    )

    from app.models import Invoice

    await flow_svc.delete_invoice(db, user, invoice.id)
    result = await db.get(Invoice, invoice.id)
    assert result is None


def _invoice_line(po_item, qty: str, unit_price: str = "100", line_type: str = "product") -> dict:
    return {
        "po_item_id": po_item.id if po_item is not None else None,
        "line_type": line_type,
        "item_name": po_item.item_name if po_item is not None else "Unlinked",
        "qty": Decimal(qty),
        "unit_price": Decimal(unit_price),
    }


async def _invoice(db, user, supplier, number: str, lines: list[dict]):
    document = await _create_document(db, user, number)
    return await flow_svc.create_invoice(
        db,
        user,
        supplier_id=supplier.id,
        invoice_number=number,
        invoice_date=date(2026, 5, 3),
        lines_in=lines,
        attachment_document_ids=[document.id],
    )


async def _invoiced(db, po) -> tuple[list[Decimal], Decimal]:
    """Stored totals, read past the identity map so only flushed values count."""
    quantities = (
        await db.execute(
            select(POItem.qty_invoiced).where(POItem.po_id == po.id).order_by(POItem.line_no)
        )
    ).scalars()
    amount = (
        await db.execute(select(PurchaseOrder.amount_invoiced).where(PurchaseOrder.id == po.id))
    ).scalar_one()
    return list(quantities), amount


async def test_delete_invoice_gives_back_quantities_across_items_and_pos(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    _user, _supplier, _pr2, other_po = await _create_confirmed_po(db, title="Second PR")

    # Invoiced at a price other than the ordered one: PO totals use the PO price.
    await _invoice(db, user, supplier, "INV-KEEP", [_invoice_line(po.items[0], "2", "90")])
    doomed, _ = await _invoice(
        db,
        user,
        supplier,
        "INV-DOOMED",
        [
            _invoice_line(po.items[0], "3"),
            _invoice_line(po.items[0], "1"),
            _invoice_line(po.items[1], "4", "50"),
            _invoice_line(other_po.items[1], "2", "50"),
            _invoice_line(None, "7"),
        ],
    )
    assert await _invoiced(db, po) == ([Decimal("6"), Decimal("4")], Decimal("800"))
    assert await _invoiced(db, other_po) == ([Decimal("0"), Decimal("2")], Decimal("100"))

    await flow_svc.delete_invoice(db, user, doomed.id)

    assert await _invoiced(db, po) == ([Decimal("2"), Decimal("0")], Decimal("200"))
    assert await _invoiced(db, other_po) == ([Decimal("0"), Decimal("0")], Decimal("0"))


async def test_reissued_invoice_is_not_flagged_after_deletion(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    first, _ = await _invoice(db, user, supplier, "INV-REISSUE", [_invoice_line(po.items[0], "6")])

    await flow_svc.delete_invoice(db, user, first.id)
    again, validations = await _invoice(
        db, user, supplier, "INV-REISSUE", [_invoice_line(po.items[0], "6")]
    )

    assert validations[0]["severity"] == "ok"
    assert again.status == "matched"
    assert await _invoiced(db, po) == ([Decimal("6"), Decimal("0")], Decimal("600"))


async def test_delete_invoice_without_linked_lines_leaves_po_totals(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    await _invoice(db, user, supplier, "INV-LINKED", [_invoice_line(po.items[0], "2")])
    unlinked, _ = await _invoice(db, user, supplier, "INV-UNLINKED", [_invoice_line(None, "5")])

    await flow_svc.delete_invoice(db, user, unlinked.id)

    assert await _invoiced(db, po) == ([Decimal("2"), Decimal("0")], Decimal("200"))


async def test_delete_invoice_follows_manual_matching(seeded_db_session):
    """Matching a line by hand counts it whatever its type, and so must deletion."""
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    widget = po.items[0]
    kept, _ = await _invoice(
        db, user, supplier, "INV-NOTE-KEPT", [_invoice_line(None, "1", line_type="note")]
    )
    matched, _ = await _invoice(
        db, user, supplier, "INV-NOTE-GONE", [_invoice_line(None, "2", line_type="note")]
    )
    product, _ = await _invoice(db, user, supplier, "INV-PRODUCT", [_invoice_line(widget, "3")])
    for invoice in (kept, matched):
        await flow_svc.match_invoice_line(db, user, invoice.id, invoice.lines[0].id, widget.id)
    assert (await _invoiced(db, po))[0][0] == Decimal("6")

    await flow_svc.delete_invoice(db, user, product.id)
    assert await _invoiced(db, po) == ([Decimal("3"), Decimal("0")], Decimal("300"))

    await flow_svc.delete_invoice(db, user, matched.id)
    assert await _invoiced(db, po) == ([Decimal("1"), Decimal("0")], Decimal("100"))


async def test_delete_invoice_ignores_linked_lines_creation_never_counted(seeded_db_session):
    """Creation links a freight line to its PO item without adding to qty_invoiced."""
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    widget = po.items[0]
    await _invoice(db, user, supplier, "INV-GOODS", [_invoice_line(widget, "2")])
    freight, _ = await _invoice(
        db, user, supplier, "INV-FREIGHT", [_invoice_line(widget, "1", line_type="freight")]
    )
    assert (await _invoiced(db, po))[0][0] == Decimal("2")

    await flow_svc.delete_invoice(db, user, freight.id)

    assert await _invoiced(db, po) == ([Decimal("2"), Decimal("0")], Decimal("200"))


@pytest.mark.parametrize(
    ("deleted_lines", "expected"),
    [
        ([("2", "freight")], Decimal("5")),
        ([("2", "freight"), ("3", "product")], Decimal("5")),
    ],
)
async def test_delete_invoice_keeps_what_a_surviving_matched_line_counted(
    seeded_db_session, deleted_lines, expected
):
    """A line linked on creation never counted, so deleting it takes nothing away."""
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    widget = po.items[0]
    kept, _ = await _invoice(
        db, user, supplier, "INV-MATCHED", [_invoice_line(None, "5", line_type="freight")]
    )
    await flow_svc.match_invoice_line(db, user, kept.id, kept.lines[0].id, widget.id)
    doomed, _ = await _invoice(
        db,
        user,
        supplier,
        "INV-LINKED-ON-CREATION",
        [_invoice_line(widget, qty, line_type=kind) for qty, kind in deleted_lines],
    )

    await flow_svc.delete_invoice(db, user, doomed.id)

    assert await _invoiced(db, po) == ([expected, Decimal("0")], expected * 100)


async def test_delete_invoice_never_guesses_when_line_history_is_ambiguous(seeded_db_session):
    """The matched line is deleted and an uncounted one remains: do not go too low."""
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    widget = po.items[0]
    await _invoice(
        db, user, supplier, "INV-UNCOUNTED", [_invoice_line(widget, "2", line_type="freight")]
    )
    matched, _ = await _invoice(
        db, user, supplier, "INV-COUNTED", [_invoice_line(None, "5", line_type="freight")]
    )
    await flow_svc.match_invoice_line(db, user, matched.id, matched.lines[0].id, widget.id)

    await flow_svc.delete_invoice(db, user, matched.id)

    # Nothing records that the remaining line never counted. Its quantity is the most
    # that can be left over, where before this fix all 5 would have stayed.
    assert await _invoiced(db, po) == ([Decimal("2"), Decimal("0")], Decimal("200"))


async def test_delete_invoice_clears_quantity_leaked_by_an_earlier_deletion(seeded_db_session):
    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)
    await _invoice(db, user, supplier, "INV-STAYS", [_invoice_line(po.items[0], "1")])
    doomed, _ = await _invoice(db, user, supplier, "INV-GOES", [_invoice_line(po.items[0], "2")])
    po.items[0].qty_invoiced += Decimal("3")
    await db.commit()

    await flow_svc.delete_invoice(db, user, doomed.id)

    assert await _invoiced(db, po) == ([Decimal("1"), Decimal("0")], Decimal("100"))


async def test_create_shipment_success(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[
            {
                "po_item_id": po.items[0].id,
                "qty_shipped": Decimal("2"),
            }
        ],
        carrier="SF Express",
        tracking_number="SF123",
        expected_date=date(2026, 5, 10),
    )

    assert shipment.po_id == po.id
    assert shipment.batch_no == 1
    assert shipment.shipment_number == f"{po.po_number}-S01"
    assert shipment.status == "in_transit"
    assert shipment.carrier == "SF Express"
    assert shipment.tracking_number == "SF123"
    assert len(shipment.items) == 1
    assert shipment.items[0].po_item_id == po.items[0].id
    assert shipment.items[0].qty_shipped == Decimal("2.0000")
    assert shipment.items[0].qty_received == Decimal("0.0000")
    await db.refresh(po.items[0])
    assert po.items[0].qty_received == Decimal("0.0000")


async def test_update_shipment_changes_status_carrier_tracking(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("2")}],
        carrier="Old Carrier",
        tracking_number="OLD-1",
    )

    from app.schemas import ShipmentUpdate

    updated = await flow_svc.update_shipment(
        db,
        user,
        shipment.id,
        ShipmentUpdate(
            status="arrived",
            carrier="New Carrier",
            tracking_number="NEW-1",
            actual_date=date(2026, 5, 11),
        ),
    )

    assert updated.status == "arrived"
    assert updated.carrier == "New Carrier"
    assert updated.tracking_number == "NEW-1"
    assert updated.actual_date == date(2026, 5, 11)


async def test_delete_shipment_success(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    shipment = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("1")}],
    )

    await flow_svc.delete_shipment(db, user, shipment.id)

    from app.models import Shipment

    assert await db.get(Shipment, shipment.id) is None


async def test_create_payment_success(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Payment contract", total_amount=Decimal("1000")
    )

    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("250"),
        contract_id=contract.id,
        due_date=date(2026, 5, 20),
        payment_method="bank_transfer",
        notes="deposit",
    )

    assert payment.po_id == po.id
    assert payment.contract_id == contract.id
    assert payment.installment_no == 1
    assert payment.payment_number == f"{po.po_number}-P01"
    assert payment.amount == Decimal("250.0000")
    assert payment.currency == po.currency
    assert payment.due_date == date(2026, 5, 20)
    assert payment.payment_method == "bank_transfer"
    assert payment.status == "pending"
    assert payment.notes == "deposit"


async def test_confirm_payment_changes_status(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    contract = await flow_svc.create_contract(
        db, user, po.id, title="Confirm payment", total_amount=Decimal("1000")
    )
    payment = await flow_svc.create_payment(
        db,
        user,
        po.id,
        amount=Decimal("300"),
        contract_id=contract.id,
        due_date=date(2026, 5, 22),
    )

    confirmed = await flow_svc.confirm_payment(
        db,
        user,
        payment.id,
        payment_date=date(2026, 5, 23),
        transaction_ref="TXN-123",
    )

    assert confirmed.status == "confirmed"
    assert confirmed.payment_date == date(2026, 5, 23)
    assert confirmed.transaction_ref == "TXN-123"
    refreshed_payment = await db.get(PaymentRecord, payment.id)
    assert refreshed_payment is not None
    assert refreshed_payment.status == "confirmed"
    await db.refresh(po)
    assert po.amount_paid == Decimal("300.0000")


# ── receipts: receiving as its own act (v1.58.4) ─────────────────────────────
# Receiving used to be folded into the batch (qty_received lived on ShipmentItem
# and the buyer filled it). It now has its own rows, so a line can be accepted in
# several passes and editing a batch can no longer move the received total.


async def test_receipt_can_be_recorded_in_several_passes(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    first = await flow_svc.create_receipts(
        db, user, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("2")}]
    )
    second = await flow_svc.create_receipts(
        db, user, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("3")}]
    )

    assert len(first) == 1
    assert len(second) == 1
    after = await purchase_svc.get_po(db, po.id)
    assert after.items[0].qty_received == Decimal("5")
    assert after.status == "partially_received"
    assert len(await flow_svc.list_receipts(db, po.id)) == 2


async def test_delete_receipt_rolls_po_back(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    receipts = await flow_svc.create_receipts(
        db, user, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("2")}]
    )
    assert (await purchase_svc.get_po(db, po.id)).status == "partially_received"

    await flow_svc.delete_receipt(db, user, receipts[0].id)

    after = await purchase_svc.get_po(db, po.id)
    assert after.items[0].qty_received == Decimal("0")
    # No receipts and no batch: back to the pre-shipment state.
    assert after.status == "confirmed"


async def test_deleting_a_batch_keeps_its_receipts(seeded_db_session):
    """Removing a batch must not erase the fact that goods were accepted."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    shipment = await flow_svc.create_shipment(
        db, user, po.id, items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("3")}]
    )
    await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [{"po_item_id": po.items[0].id, "qty": Decimal("3"), "shipment_id": shipment.id}],
    )
    assert (await purchase_svc.get_po(db, po.id)).items[0].qty_received == Decimal("3")

    await flow_svc.delete_shipment(db, user, shipment.id)

    after = await purchase_svc.get_po(db, po.id)
    assert after.items[0].qty_received == Decimal("3")
    receipts = await flow_svc.list_receipts(db, po.id)
    assert receipts[0].shipment_id is None


async def test_batch_quantity_edit_does_not_move_received_total(seeded_db_session):
    """The batch edit path only touches what was shipped."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    shipment = await flow_svc.create_shipment(
        db, user, po.id, items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("6")}]
    )
    await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [{"po_item_id": po.items[0].id, "qty": Decimal("2"), "shipment_id": shipment.id}],
    )

    await flow_svc.update_shipment(
        db,
        user,
        shipment.id,
        ShipmentUpdate(
            items=[
                ShipmentItemQtyIn(shipment_item_id=shipment.items[0].id, qty_shipped=Decimal("1"))
            ]
        ),
    )

    refreshed = (
        await db.execute(
            select(Shipment).where(Shipment.id == shipment.id).options(selectinload(Shipment.items))
        )
    ).scalar_one()
    assert refreshed.items[0].qty_shipped == Decimal("1")
    after = await purchase_svc.get_po(db, po.id)
    assert after.items[0].qty_received == Decimal("2")  # untouched


async def test_batch_cache_shows_what_that_batch_contributed(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    first = await flow_svc.create_shipment(
        db, user, po.id, items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("3")}]
    )
    second = await flow_svc.create_shipment(
        db, user, po.id, items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("3")}]
    )
    await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [{"po_item_id": po.items[0].id, "qty": Decimal("1"), "shipment_id": first.id}],
    )
    await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [{"po_item_id": po.items[0].id, "qty": Decimal("2"), "shipment_id": second.id}],
    )

    rows = (
        (
            await db.execute(
                select(Shipment)
                .where(Shipment.id.in_([first.id, second.id]))
                .options(selectinload(Shipment.items))
            )
        )
        .scalars()
        .all()
    )
    by_id = {s.id: s.items[0].qty_received for s in rows}
    assert by_id[first.id] == Decimal("1")
    assert by_id[second.id] == Decimal("2")
    assert (await purchase_svc.get_po(db, po.id)).items[0].qty_received == Decimal("3")


async def _received_by_line(db, shipment_id) -> dict[int, Decimal]:
    shipment = (
        await db.execute(
            select(Shipment).where(Shipment.id == shipment_id).options(selectinload(Shipment.items))
        )
    ).scalar_one()
    return {item.line_no: item.qty_received for item in shipment.items}


async def test_batch_lines_only_count_receipts_for_their_own_po_item(seeded_db_session):
    """A multi-line batch must not show the whole batch's total on every line."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    widget, cable = po.items

    batch = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[
            {"po_item_id": widget.id, "qty_shipped": Decimal("6")},
            {"po_item_id": cable.id, "qty_shipped": Decimal("4")},
        ],
    )
    other = await flow_svc.create_shipment(
        db, user, po.id, items_in=[{"po_item_id": widget.id, "qty_shipped": Decimal("1")}]
    )

    receipts = await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [
            {"po_item_id": widget.id, "qty": Decimal("5"), "shipment_id": batch.id},
            {"po_item_id": cable.id, "qty": Decimal("2"), "shipment_id": batch.id},
            # Not tied to a batch: counts for the order, not for any batch line.
            {"po_item_id": cable.id, "qty": Decimal("1")},
        ],
    )

    assert await _received_by_line(db, batch.id) == {1: Decimal("5"), 2: Decimal("2")}
    assert await _received_by_line(db, other.id) == {1: Decimal("0")}
    after = await purchase_svc.get_po(db, po.id)
    assert [i.qty_received for i in after.items] == [Decimal("5"), Decimal("3")]
    assert after.qty_received == Decimal("8")
    assert after.status == "partially_received"

    cable_receipt = next(r for r in receipts if r.po_item_id == cable.id and r.shipment_id)
    await flow_svc.delete_receipt(db, user, cable_receipt.id)

    assert await _received_by_line(db, batch.id) == {1: Decimal("5"), 2: Decimal("0")}


@pytest.mark.parametrize(
    ("received", "expected"),
    [
        ("1", {1: Decimal("1"), 2: Decimal("0"), 3: Decimal("0")}),
        ("3", {1: Decimal("2"), 2: Decimal("0"), 3: Decimal("1")}),
        # More than the batch shipped: the excess stays visible on the last line.
        ("6", {1: Decimal("2"), 2: Decimal("0"), 3: Decimal("4")}),
    ],
)
async def test_batch_lines_sharing_a_po_item_split_its_receipts(
    seeded_db_session, received, expected
):
    """Nothing stops a batch listing one PO item twice; receipts are not counted twice."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    widget, cable = po.items

    batch = await flow_svc.create_shipment(
        db,
        user,
        po.id,
        items_in=[
            {"po_item_id": widget.id, "qty_shipped": Decimal("2")},
            {"po_item_id": cable.id, "qty_shipped": Decimal("4")},
            {"po_item_id": widget.id, "qty_shipped": Decimal("3")},
        ],
    )
    await flow_svc.create_receipts(
        db,
        user,
        po.id,
        [{"po_item_id": widget.id, "qty": Decimal(received), "shipment_id": batch.id}],
    )

    assert await _received_by_line(db, batch.id) == expected


async def test_create_receipt_rejects_over_receipt(seeded_db_session):
    """Receiving into a line may not exceed ordered qty x tolerance."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    await flow_svc.create_receipts(
        db, user, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("5")}]
    )

    with pytest.raises(HTTPException) as excinfo:
        # 5 + 2 > 6 ordered
        await flow_svc.create_receipts(
            db, user, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("2")}]
        )

    assert excinfo.value.status_code == 409
    assert "over_receipt" in str(excinfo.value.detail)


async def test_create_receipt_rejects_terminal_po(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)
    po.status = "cancelled"
    await db.commit()

    with pytest.raises(HTTPException) as excinfo:
        await flow_svc.create_receipts(
            db, user, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("1")}]
        )

    assert excinfo.value.status_code == 409
    assert "receipt.po_not_receivable" in str(excinfo.value.detail)


async def test_create_receipt_rejects_non_positive_qty(seeded_db_session):
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    with pytest.raises(HTTPException) as excinfo:
        await flow_svc.create_receipts(
            db, user, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("0")}]
        )

    assert excinfo.value.status_code == 422


async def test_delete_receipt_needs_owner_or_manager(seeded_db_session):
    """Someone else's receipt is not another requester's to undo."""
    db = seeded_db_session
    owner = await _get_user(db, "alice")
    other = await _get_user(db, "bob")
    _u, _supplier, _pr, po = await _create_confirmed_po(db, username="alice")

    receipts = await flow_svc.create_receipts(
        db, owner, po.id, [{"po_item_id": po.items[0].id, "qty": Decimal("1")}]
    )

    with pytest.raises(HTTPException) as excinfo:
        await flow_svc.delete_receipt(db, other, receipts[0].id)

    assert excinfo.value.status_code == 403
    assert (await purchase_svc.get_po(db, po.id)).items[0].qty_received == Decimal("1")


async def test_terminal_states_survive_recompute(seeded_db_session):
    """A cancelled order with a leftover batch must stay cancelled."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    await flow_svc.create_shipment(
        db, user, po.id, items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("3")}]
    )
    po.status = "cancelled"
    await db.commit()
    await flow_svc.recompute_po_receipt(db, po.id)
    await db.commit()

    after = await purchase_svc.get_po(db, po.id)
    assert after.status == "cancelled"


async def test_po_response_carries_the_purchasing_entity(seeded_db_session):
    """The order page shows "our entity"; it lives on the joined company."""
    db = seeded_db_session
    _user, _supplier, _pr, po = await _create_confirmed_po(db)

    loaded = await purchase_svc.get_po(db, po.id)
    out = POOut.model_validate(loaded)

    assert out.company_id == loaded.company_id
    assert out.company_name


async def test_contract_inherits_the_ordering_entity(seeded_db_session):
    """A contract belongs to the entity that placed the order it came from."""
    db = seeded_db_session
    user, _supplier, _pr, po = await _create_confirmed_po(db)

    contract = await flow_svc.create_contract(
        db, user, po.id, title="主体继承合同", total_amount=Decimal("800")
    )

    assert contract.company_id == po.company_id
    out = ContractOut.model_validate(contract)
    assert out.company_id == po.company_id


async def test_invoice_attachment_add_replace_and_delete(seeded_db_session):
    from app.models import InvoiceDocument

    db = seeded_db_session
    user, supplier, _pr, po = await _create_confirmed_po(db)

    def _make_doc(name: str) -> Document:
        d = Document(
            id=new_uuid(),
            storage_key=f"inv/{new_uuid()}.pdf",
            storage_backend="local",
            original_filename=name,
            content_type="application/pdf",
            file_size=1024,
            content_hash=f"h-{new_uuid()}",
            doc_category="invoice",
            uploaded_by_id=user.id,
        )
        db.add(d)
        return d

    doc1 = _make_doc("old.pdf")
    doc2 = _make_doc("extra.pdf")
    doc3 = _make_doc("intact.pdf")
    await db.flush()

    inv, _ = await flow_svc.create_invoice(
        db,
        user,
        supplier_id=supplier.id,
        invoice_number=f"INV-ATT-{str(new_uuid())[:8]}",
        invoice_date=date(2026, 12, 7),
        lines_in=[
            {
                "line_type": "product",
                "po_item_id": po.items[0].id,
                "item_name": "ACME Server",
                "qty": Decimal("1"),
                "unit_price": Decimal("100"),
                "tax_amount": Decimal("13"),
            }
        ],
        attachment_document_ids=[doc1.id],
    )

    # Cannot delete the sole remaining attachment.
    with pytest.raises(HTTPException) as exc_last:
        await flow_svc.delete_invoice_attachment(db, user, inv.id, doc1.id)
    assert exc_last.value.status_code == 400

    # Replace in-place preserves order and swaps document_id.
    replaced = await flow_svc.replace_invoice_attachment(db, user, inv.id, doc1.id, doc3.id)
    assert replaced.document_id == doc3.id
    assert replaced.display_order == 0

    # Add a second attachment, then delete it cleanly.
    added = await flow_svc.add_invoice_attachment(db, user, inv.id, doc2.id)
    assert added.document_id == doc2.id
    assert added.display_order == 1

    await flow_svc.delete_invoice_attachment(db, user, inv.id, doc2.id)
    remaining = (
        (await db.execute(select(InvoiceDocument).where(InvoiceDocument.invoice_id == inv.id)))
        .scalars()
        .all()
    )
    assert [r.document_id for r in remaining] == [doc3.id]


async def test_close_po_reopens_pr_and_allows_company_change_and_reconvert(seeded_db_session):
    from datetime import date

    from app.models import Company, PRStatus
    from app.schemas import PRCreateIn, PRItemIn, PRUpdateIn

    db = seeded_db_session
    alice = await _get_user(db, "alice")
    bob = await _get_user(db, "bob")
    sup = (await db.execute(select(Supplier).limit(1))).scalar_one()

    alt_co = Company(code="ALTCO", name_zh="替代采购主体")
    db.add(alt_co)
    await db.flush()

    pr = await purchase_svc.create_pr(
        db,
        alice,
        PRCreateIn(
            title="跨楼耗材测试",
            company_id=alice.company_id,
            department_id=bob.department_id,
            expected_delivery_date=date(2026, 12, 31),
            items=[
                PRItemIn(
                    line_no=1,
                    item_name="光模块 800G",
                    qty=Decimal("10"),
                    uom="EA",
                    unit_price=Decimal("2000"),
                    supplier_id=sup.id,
                )
            ],
        ),
    )
    await purchase_svc.submit_pr(db, alice, pr.id)
    await purchase_svc.decide_pr(
        db,
        bob,
        pr.id,
        type("Dec", (), {"action": "approve", "comment": "ok", "return_target": "requester"})(),
    )
    pos = await purchase_svc.convert_pr_to_po(db, alice, pr.id)
    assert len(pos) == 1
    po = pos[0]
    assert po.company_id == alice.company_id

    # Empty reason rejected
    with pytest.raises(HTTPException) as exc_empty:
        await purchase_svc.close_po(db, alice, po.id, "   ")
    assert exc_empty.value.status_code == 422

    # Shipment blocks closing until cancelled
    shipment = await flow_svc.create_shipment(
        db,
        alice,
        po.id,
        items_in=[{"po_item_id": po.items[0].id, "qty_shipped": Decimal("5")}],
        carrier="SF",
        tracking_number="SF001",
    )
    with pytest.raises(HTTPException) as exc_ship:
        await purchase_svc.close_po(db, alice, po.id, "主体选错")
    assert exc_ship.value.status_code == 409

    from app.schemas import ShipmentUpdate

    await flow_svc.update_shipment(db, alice, shipment.id, ShipmentUpdate(status="cancelled"))

    # Close PO cleanly -> status becomes cancelled, close_reason recorded, PR reopens to approved!
    closed_po = await purchase_svc.close_po(db, alice, po.id, "采购主体需从悉数调整为佳期")
    assert closed_po.status == "cancelled"
    assert closed_po.close_reason == "采购主体需从悉数调整为佳期"
    assert closed_po.closed_by_id == alice.id
    assert closed_po.closed_at is not None

    from app.schemas import POOut

    po_out = POOut.model_validate(closed_po)
    assert po_out.close_reason == "采购主体需从悉数调整为佳期"
    assert po_out.closed_by_name == alice.display_name

    # Cannot close twice
    with pytest.raises(HTTPException) as exc_dup:
        await purchase_svc.close_po(db, alice, po.id, "again")
    assert exc_dup.value.status_code == 409

    # PR is back to approved, buyer edits company_id, and reconverts to a new PO with new company
    pr_reopened = await purchase_svc.get_pr(db, alice, pr.id)
    assert pr_reopened.status == PRStatus.APPROVED.value

    await purchase_svc.update_pr(db, alice, pr.id, PRUpdateIn(company_id=alt_co.id))
    new_pos = await purchase_svc.convert_pr_to_po(db, alice, pr.id)
    assert len(new_pos) == 1
    assert new_pos[0].id != po.id
    assert new_pos[0].company_id == alt_co.id

    # Optional reapproval mode returns PR to pending_procurement_review
    closed_po2 = await purchase_svc.close_po(
        db, alice, new_pos[0].id, "变更主体需复审", require_reapproval=True
    )
    assert closed_po2.status == "cancelled"
    pr_triage = await purchase_svc.get_pr(db, alice, pr.id)
    assert pr_triage.status == PRStatus.PENDING_PROCUREMENT_REVIEW.value
