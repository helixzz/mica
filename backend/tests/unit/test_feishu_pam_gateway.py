"""Unit & API tests for Feishu PAM Gateway client, token rotation, SSRF guard, and callback endpoint."""

from __future__ import annotations

import time
from datetime import date
from decimal import Decimal
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from sqlalchemy import select

from app.core.crypto import decrypt
from app.models import (
    Company,
    Contract,
    ContractStatus,
    FeishuGatewayEvent,
    FeishuPaymentApproval,
    FeishuPaymentApprovalItem,
    FeishuPaymentStage,
    PaymentRecord,
    PaymentStatus,
    PurchaseOrder,
    PurchaseRequisition,
    Supplier,
    SystemParameter,
    User,
    new_uuid,
)
from app.services.feishu import get_approval_client
from app.services.feishu.client import FeishuClient, FeishuError
from app.services.feishu.pam_gateway import (
    PARAM_ACCESS_TOKEN_ENC,
    PARAM_BASE_URL,
    PARAM_EXPECTED_UPN,
    PARAM_PROVIDER,
    PARAM_REFRESH_TOKEN_ENC,
    FeishuApprovalGatewayClient,
    clear_pam_gateway_caches,
    get_pam_gateway_config,
    save_pam_gateway_credentials,
    validate_gateway_base_url,
    verify_gateway_callback_bearer,
)
from app.services.system_params import system_params


async def _set_param(db, key: str, value) -> None:
    row = (await db.execute(select(SystemParameter).where(SystemParameter.key == key))).scalar_one()
    row.value = value
    await db.flush()
    system_params.invalidate(key)


@pytest.fixture(autouse=True)
def _clean_caches():
    clear_pam_gateway_caches()
    system_params.invalidate()
    yield
    clear_pam_gateway_caches()
    system_params.invalidate()


def test_validate_gateway_base_url_blocks_loopback_and_metadata():
    with pytest.raises(FeishuError):
        validate_gateway_base_url("https://127.0.0.1:8443")
    with pytest.raises(FeishuError):
        validate_gateway_base_url("https://169.254.169.254/latest")
    with pytest.raises(FeishuError):
        validate_gateway_base_url("https://localhost/gw")
    with pytest.raises(FeishuError):
        validate_gateway_base_url("http://gw.internal.local")  # http disallowed by default
    # Internal private IP or corporate HTTPS hostname is allowed
    assert validate_gateway_base_url("https://10.8.252.223/") == "https://10.8.252.223"


async def test_provider_factory_switches_between_direct_and_pam_gateway(seeded_db_session):
    c1 = await get_approval_client(seeded_db_session)
    assert isinstance(c1, FeishuClient)
    await c1.close()

    await _set_param(seeded_db_session, PARAM_PROVIDER, "pam_gateway")
    c2 = await get_approval_client(seeded_db_session)
    assert isinstance(c2, FeishuApprovalGatewayClient)
    await c2.close()


async def test_gateway_client_rotates_refresh_token_and_uploads_to_v2_path(seeded_db_session):
    await _set_param(seeded_db_session, PARAM_BASE_URL, "https://10.8.252.223")
    await _set_param(seeded_db_session, "auth.feishu.approval_code", "APP-CODE-1")
    await save_pam_gateway_credentials(
        seeded_db_session,
        refresh_token="ref-initial-001",
        access_token="",
        access_expires_at=0,
    )
    await seeded_db_session.commit()

    seen_requests: list[tuple[str, str, dict[str, str]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append((request.method, str(request.url), dict(request.headers)))
        if request.url.path == "/oauth/token":
            assert b"refresh_token=ref-initial-001" in request.content
            return httpx.Response(
                200,
                json={
                    "access_token": "acc-new-002",
                    "refresh_token": "ref-rotated-002",
                    "expires_in": 7200,
                },
            )
        if request.url.path == "/approval/openapi/v2/file/upload":
            assert request.url.params.get("approval_code") == "APP-CODE-1"
            assert request.headers.get("authorization") == "Bearer acc-new-002"
            return httpx.Response(
                200,
                json={
                    "code": 0,
                    "msg": "success",
                    "data": {"code": "FILE-CODE-99", "url": "https://cdn.example/f"},
                },
            )
        if request.url.path == "/open-apis/approval/v4/approvals/APP-CODE-1":
            assert request.headers.get("authorization") == "Bearer acc-new-002"
            return httpx.Response(
                200,
                json={"code": 0, "data": {"approval_name": "付款申请", "status": "ACTIVE"}},
            )
        raise AssertionError(f"Unexpected path: {request.url}")

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, follow_redirects=False) as mock_http:
        gw = FeishuApprovalGatewayClient(seeded_db_session, http_client=mock_http)
        up = await gw.upload_approval_file(
            filename="contract.pdf",
            content=b"%PDF-1.4 test",
            file_type="attachment",
            content_type="application/pdf",
        )
        assert up["code"] == "FILE-CODE-99"

        # Second call reuses cached/rotated access token without re-calling /oauth/token
        defn = await gw.get_approval_definition("APP-CODE-1")
        assert defn["data"]["approval_name"] == "付款申请"

    oauth_calls = [r for r in seen_requests if r[1].endswith("/oauth/token")]
    assert len(oauth_calls) == 1

    # Verify rotated tokens were AEAD-encrypted and persisted in DB
    cfg = await get_pam_gateway_config(seeded_db_session)
    assert cfg["refresh_token"] == "ref-rotated-002"
    assert cfg["access_token"] == "acc-new-002"
    assert cfg["access_expires_at"] > int(time.time())

    raw_row = (
        await seeded_db_session.execute(
            select(SystemParameter).where(SystemParameter.key == PARAM_REFRESH_TOKEN_ENC)
        )
    ).scalar_one()
    assert raw_row.value != "ref-rotated-002"
    assert decrypt(str(raw_row.value)) == "ref-rotated-002"


async def test_gateway_client_retries_once_on_401(seeded_db_session):
    await _set_param(seeded_db_session, PARAM_BASE_URL, "https://10.8.252.223")
    await save_pam_gateway_credentials(
        seeded_db_session,
        refresh_token="ref-stale-1",
        access_token="acc-stale-1",
        access_expires_at=int(time.time()) + 3600,
    )
    await seeded_db_session.commit()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/oauth/token":
            return httpx.Response(
                200,
                json={
                    "access_token": "acc-fresh-2",
                    "refresh_token": "ref-fresh-2",
                    "expires_in": 7200,
                },
            )
        if request.url.path == "/gateway/approval/me":
            if request.headers.get("authorization") == "Bearer acc-stale-1":
                return httpx.Response(401, json={"code": 99991663, "msg": "token expired"})
            return httpx.Response(
                200, json={"code": 0, "data": {"approval_permissions": ["operate"]}}
            )
        raise AssertionError(f"Unexpected path: {request.url}")

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(handler), follow_redirects=False
    ) as mock_http:
        gw = FeishuApprovalGatewayClient(seeded_db_session, http_client=mock_http)
        res = await gw.get_approval_me()
        assert res["data"]["approval_permissions"] == ["operate"]

    cfg = await get_pam_gateway_config(seeded_db_session)
    assert cfg["access_token"] == "acc-fresh-2"
    assert cfg["refresh_token"] == "ref-fresh-2"


async def test_verify_callback_bearer_checks_upn_and_caches(seeded_db_session):
    await _set_param(seeded_db_session, PARAM_BASE_URL, "https://10.8.252.223")
    await _set_param(seeded_db_session, PARAM_EXPECTED_UPN, "svc-gw@example.com")

    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        tok = request.headers.get("authorization")
        if tok == "Bearer good-tok":
            return httpx.Response(200, json={"upn": "SVC-GW@example.com"})
        if tok == "Bearer wrong-upn-tok":
            return httpx.Response(200, json={"upn": "other@example.com"})
        return httpx.Response(401, json={"error": "invalid_token"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_http:
        upn = await verify_gateway_callback_bearer(
            seeded_db_session, "good-tok", http_client=mock_http
        )
        assert upn == "svc-gw@example.com"
        # Cached on 2nd call
        upn2 = await verify_gateway_callback_bearer(
            seeded_db_session, "good-tok", http_client=mock_http
        )
        assert upn2 == "svc-gw@example.com"
        assert calls == 1

        with pytest.raises(FeishuError, match="forbidden"):
            await verify_gateway_callback_bearer(
                seeded_db_session, "wrong-upn-tok", http_client=mock_http
            )

        with pytest.raises(FeishuError, match="invalid_gateway_token"):
            await verify_gateway_callback_bearer(
                seeded_db_session, "bad-tok", http_client=mock_http
            )


@pytest.fixture
async def seeded_api_client(seeded_db_session):
    from httpx import ASGITransport

    from app.db import get_db
    from app.main import app

    async def _override_get_db():
        yield seeded_db_session

    app.dependency_overrides[get_db] = _override_get_db
    try:
        async with httpx.AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://testserver",
        ) as ac:
            yield ac
    finally:
        app.dependency_overrides.clear()


async def test_gateway_events_endpoint_idempotency_and_retry_semantics(
    seeded_api_client, seeded_db_session
):
    await _set_param(seeded_db_session, PARAM_PROVIDER, "pam_gateway")
    await _set_param(seeded_db_session, PARAM_BASE_URL, "https://10.8.252.223")
    await _set_param(seeded_db_session, PARAM_EXPECTED_UPN, "gw@example.com")
    await _set_param(seeded_db_session, "auth.feishu.approval_code", "APPROVAL-77C")

    # Seed a tracked FeishuPaymentApproval + pending PaymentRecord linked to a PO + Contract
    user = (
        await seeded_db_session.execute(select(User).where(User.username == "admin"))
    ).scalar_one()
    company = (await seeded_db_session.execute(select(Company).limit(1))).scalar_one()
    supplier = Supplier(id=new_uuid(), name="GW Test Supplier", code="SUP-GW-1")
    seeded_db_session.add(supplier)
    await seeded_db_session.flush()
    pr = PurchaseRequisition(
        id=new_uuid(),
        pr_number="PR-GW-001",
        title="GW Test PR",
        business_reason="GW test",
        requester_id=user.id,
        company_id=company.id,
        currency="CNY",
    )
    seeded_db_session.add(pr)
    await seeded_db_session.flush()
    po = PurchaseOrder(
        id=new_uuid(),
        po_number="PO-GW-001",
        pr_id=pr.id,
        supplier_id=supplier.id,
        company_id=company.id,
        created_by_id=user.id,
        currency="CNY",
        total_amount=Decimal("100.00"),
    )
    seeded_db_session.add(po)
    await seeded_db_session.flush()
    contract = Contract(
        id=new_uuid(),
        contract_number="ACME-GW-001",
        title="Gateway Callback Contract",
        po_id=po.id,
        company_id=company.id,
        supplier_id=supplier.id,
        total_amount=Decimal("100.00"),
        currency="CNY",
        status=ContractStatus.ACTIVE.value,
    )
    seeded_db_session.add(contract)
    await seeded_db_session.flush()

    pay = PaymentRecord(
        id=new_uuid(),
        payment_number="PAY-GW-001",
        po_id=po.id,
        contract_id=contract.id,
        amount=Decimal("100.00"),
        currency="CNY",
        due_date=date(2026, 12, 31),
        transaction_ref="INST-GW-001",
        status=PaymentStatus.PENDING.value,
    )
    seeded_db_session.add(pay)
    await seeded_db_session.flush()

    appr = FeishuPaymentApproval(
        id=new_uuid(),
        instance_code="INST-GW-001",
        approval_code="APPROVAL-77C",
        initiator_id=user.id,
        reason="Gateway callback test",
        feishu_status="PENDING",
        business_stage=FeishuPaymentStage.IN_REVIEW.value,
        source="mica",
    )
    seeded_db_session.add(appr)
    await seeded_db_session.flush()
    seeded_db_session.add(
        FeishuPaymentApprovalItem(
            id=new_uuid(),
            approval_id=appr.id,
            row_index=0,
            po_id=po.id,
            contract_id=contract.id,
            payment_record_id=pay.id,
            amount=Decimal("100.00"),
            currency="CNY",
        )
    )
    await seeded_db_session.commit()

    payload = {
        "approval_code": "APPROVAL-77C",
        "event": {
            "type": "approval_task",
            "approval_code": "APPROVAL-77C",
            "instance_code": "INST-GW-001",
        },
        "instance": None,
    }

    # 1) Missing bearer -> 401
    r_unauth = await seeded_api_client.post(
        "/api/v1/feishu/gateway/events",
        headers={"X-FHG-Event-ID": "evt-001", "X-FHG-Event-Type": "approval_task"},
        json=payload,
    )
    assert r_unauth.status_code == 401

    # 2) First attempt fails during sync -> MUST return 502 (non-2xx) so gateway retries
    with (
        patch(
            "app.api.v1.feishu_webhook.verify_gateway_callback_bearer",
            AsyncMock(return_value="gw@example.com"),
        ),
        patch(
            "app.services.feishu.payment_approval.sync_feishu_approval_instance",
            AsyncMock(side_effect=RuntimeError("transient upstream glitch")),
        ),
    ):
        r_fail = await seeded_api_client.post(
            "/api/v1/feishu/gateway/events",
            headers={
                "Authorization": "Bearer test-tok",
                "X-FHG-Event-ID": "evt-retry-1",
                "X-FHG-Event-Type": "approval_task",
            },
            json=payload,
        )
    assert r_fail.status_code == 502

    # 3) Retry with SAME X-FHG-Event-ID succeeds -> 200 and records status='processed'
    sync_mock = AsyncMock(return_value=appr)
    with (
        patch(
            "app.api.v1.feishu_webhook.verify_gateway_callback_bearer",
            AsyncMock(return_value="gw@example.com"),
        ),
        patch("app.services.feishu.payment_approval.sync_feishu_approval_instance", sync_mock),
    ):
        r_ok = await seeded_api_client.post(
            "/api/v1/feishu/gateway/events",
            headers={
                "Authorization": "Bearer test-tok",
                "X-FHG-Event-ID": "evt-retry-1",
                "X-FHG-Event-Type": "approval_task",
            },
            json=payload,
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["ok"] is True
        assert sync_mock.await_count == 1

        # 4) Duplicate delivery of the already-processed X-FHG-Event-ID -> 200 duplicate=True without re-syncing
        r_dup = await seeded_api_client.post(
            "/api/v1/feishu/gateway/events",
            headers={
                "Authorization": "Bearer test-tok",
                "X-FHG-Event-ID": "evt-retry-1",
                "X-FHG-Event-Type": "approval_task",
            },
            json=payload,
        )
        assert r_dup.status_code == 200
        assert r_dup.json()["duplicate"] is True
        assert sync_mock.await_count == 1  # Not called a second time!

    ev_row = (
        await seeded_db_session.execute(
            select(FeishuGatewayEvent).where(FeishuGatewayEvent.event_id == "evt-retry-1")
        )
    ).scalar_one()
    assert ev_row.status == "processed"


async def test_sensitive_system_params_are_masked_in_api_and_audit(
    seeded_api_client, seeded_db_session
):
    from app.core.security import create_access_token

    admin = (
        await seeded_db_session.execute(select(User).where(User.username == "admin"))
    ).scalar_one()
    token = create_access_token(str(admin.id), {"role": admin.role})
    headers = {"Authorization": f"Bearer {token}"}

    await save_pam_gateway_credentials(
        seeded_db_session,
        refresh_token="super-secret-refresh-token-xyz",
        access_token="super-secret-access-token-xyz",
        access_expires_at=9999999999,
    )
    await seeded_db_session.commit()

    r_list = await seeded_api_client.get(
        "/api/v1/admin/system-params?category=feishu", headers=headers
    )
    assert r_list.status_code == 200
    by_key = {row["key"]: row for row in r_list.json()}
    assert by_key[PARAM_REFRESH_TOKEN_ENC]["value"] == "••••••••"
    assert by_key[PARAM_ACCESS_TOKEN_ENC]["value"] == "••••••••"
    assert "super-secret" not in r_list.text

    # Direct write via generic system-params endpoint is forbidden for encrypted token keys
    r_put = await seeded_api_client.put(
        f"/api/v1/admin/system-params/{PARAM_REFRESH_TOKEN_ENC}",
        headers=headers,
        json={"value": "hacked"},
    )
    assert r_put.status_code == 400

    # Dedicated Feishu settings endpoint masks refresh token & blocks SSRF gateway URLs
    r_bad = await seeded_api_client.put(
        "/api/v1/admin/feishu/settings",
        headers=headers,
        json={"pam_gateway_base_url": "https://127.0.0.1:8080"},
    )
    assert r_bad.status_code == 422

    r_cfg = await seeded_api_client.get("/api/v1/admin/feishu/settings", headers=headers)
    assert r_cfg.status_code == 200
    data = r_cfg.json()
    assert data["pam_gateway_refresh_token"] == ""
    assert data["pam_gateway_has_refresh_token"] is True
    assert "super-secret" not in r_cfg.text


def test_extract_instance_code_handles_nested_v2_gateway_payloads():
    from app.services.feishu.webhooks import extract_instance_code_from_gateway_payload

    assert (
        extract_instance_code_from_gateway_payload(
            {
                "approval_code": "A1",
                "event": {
                    "schema": "2.0",
                    "event": {"instance_code": "INST-V2-NESTED"},
                },
                "instance": None,
            }
        )
        == "INST-V2-NESTED"
    )
    assert (
        extract_instance_code_from_gateway_payload(
            {
                "approval_code": "A1",
                "event": {"object": {"instance_code": "INST-OBJ-1"}},
            }
        )
        == "INST-OBJ-1"
    )
    assert (
        extract_instance_code_from_gateway_payload({"instance": {"instance_code": "INST-TOP-1"}})
        == "INST-TOP-1"
    )


async def test_gateway_client_wraps_connect_timeout_into_feishu_error(seeded_db_session):
    await _set_param(seeded_db_session, PARAM_BASE_URL, "https://10.8.252.223")
    await save_pam_gateway_credentials(
        seeded_db_session,
        refresh_token="ref-timeout-1",
        access_token="",
        access_expires_at=0,
    )
    await seeded_db_session.commit()

    def handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timed out")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_http:
        gw = FeishuApprovalGatewayClient(seeded_db_session, http_client=mock_http)
        with pytest.raises(FeishuError, match="pam_gateway_unreachable"):
            await gw.get_approval_definition("APP-1")
