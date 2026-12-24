from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app import db as database
from app.core.security import create_access_token
from app.models import ImpersonationSession, User

pytestmark = pytest.mark.asyncio(loop_scope="session")
BASE = "/api/v1"
START = BASE + "/auth/impersonate/"
ME = BASE + "/auth/me"
PR = BASE + "/purchase-requisitions"
LOG = BASE + "/admin/audit-logs"


@pytest.fixture(autouse=True)
async def isolated_sessions(seeded_client, test_engine, monkeypatch):
    # The HTTP requests and status middleware each use their own session.
    async with test_engine.connect() as connection:
        transaction = await connection.begin()
        factory = async_sessionmaker(
            connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
        )
        monkeypatch.setattr(database, "AsyncSessionLocal", factory)
        try:
            yield
        finally:
            await transaction.rollback()


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


async def identities():
    async with database.AsyncSessionLocal() as db:
        users = {u.username: u.id for u in await db.scalars(select(User))}
        admin = bearer(create_access_token(str(users["admin"]), expire_minutes=2))
        alice = bearer(create_access_token(str(users["alice"])))
        return admin, alice, users


async def test_real_actions_and_audit(seeded_client):
    c = seeded_client
    admin, alice, users = await identities()
    target = str(users["alice"])
    url = START + target
    assert (await c.post(url, headers=alice)).status_code == 403
    assert (await c.post(START + str(users["admin"]), headers=admin)).status_code == 403
    assert (await c.post(START + str(uuid4()), headers=admin)).status_code == 403
    assert (await c.post(START + "stop", headers=admin)).status_code == 403
    pat = await c.post(BASE + "/me/tokens", headers=admin, json={"name": str(uuid4())})
    assert (await c.post(url, headers=bearer(pat.json()["token"]))).status_code == 403
    session = (await c.post(url, headers=admin)).json()
    assert 0 < session["expires_in"] <= 120
    acting = bearer(session["access_token"])
    assert (await c.get(ME, headers=acting)).json() == (await c.get(ME, headers=alice)).json()
    assert (await c.get(LOG, headers=acting)).status_code == 403
    assert (await c.post(url, headers=acting)).status_code == 403
    assert (
        await c.post(BASE + "/me/tokens", headers=acting, json={"name": "denied"})
    ).status_code == 403
    payload = {"title": "Impersonation test", "expected_delivery_date": "2099-01-01"}
    result = await c.post(PR, headers=acting, json=payload)
    assert result.is_success, result.text
    pr = result.json()
    assert pr["requester_id"] == target
    detail = PR + "/" + pr["id"]
    original = await c.get(detail, headers=alice)
    assert original.is_success
    assert (await c.get(detail, headers=acting)).json() == original.json()
    assert (await c.post(START + "stop", headers=acting)).is_success
    assert (await c.get(ME, headers=acting)).status_code == 401
    logs = (await c.get(LOG, headers=admin, params={"page_size": 100})).json()["items"]
    created = next(
        entry
        for entry in logs
        if entry["event_type"] == "pr.created" and entry["resource_id"] == pr["id"]
    )
    assert created["actor_id"] == target
    attribution = created["metadata"]["impersonation"]
    assert attribution["admin_id"] == str(users["admin"])
    events = [
        entry
        for entry in logs
        if (entry["metadata"] or {}).get("session_id") == attribution["session_id"]
    ]
    assert {entry["event_type"] for entry in events} == {
        "admin.impersonation." + s for s in ("start", "request", "stop")
    }
    assert all(
        entry["actor_id"] == str(users["admin"]) and entry["resource_id"] == target
        for entry in events
    )
    assert any(entry["metadata"].get("status") == 403 for entry in events)
    assert any(
        entry["id"] == attribution["request_audit_id"]
        and entry["metadata"]["status"] == result.status_code
        for entry in events
    )
    assert session["access_token"] not in str(logs)


@pytest.mark.parametrize(
    "name,field,value",
    [
        ("admin", "role", "requester"),
        ("admin", "is_active", False),
        ("alice", "is_active", False),
        ("alice", "role", "admin"),
    ],
)
async def test_recheck_both_accounts(seeded_client, name, field, value):
    admin, _, users = await identities()
    url = START + str(users["alice"])
    token = (await seeded_client.post(url, headers=admin)).json()["access_token"]
    async with database.AsyncSessionLocal() as db:
        user = await db.get(User, users[name])
        old = getattr(user, field)
        try:
            setattr(user, field, value)
            await db.commit()
            assert (await seeded_client.get(ME, headers=bearer(token))).status_code == 401
            if name == "alice":
                assert (await seeded_client.post(url, headers=admin)).status_code == 403
        finally:
            setattr(user, field, old)
            await db.commit()
    assert (await seeded_client.get(ME, headers=bearer(token))).status_code == 401


async def test_requester_access_and_expiry(seeded_client):
    c = seeded_client
    admin, alice, users = await identities()
    result = await c.post(
        PR, headers=alice, json={"title": "Private draft", "expected_delivery_date": "2099-01-01"}
    )
    assert result.is_success, result.text
    detail = PR + "/" + result.json()["id"]
    assert (await c.get(detail, headers=admin)).is_success
    async with database.AsyncSessionLocal() as db:
        user = await db.get(User, users["carol"])
        user.role = "requester"
        await db.commit()
    actual = bearer(create_access_token(str(users["carol"])))
    session = (await c.post(START + str(users["carol"]), headers=admin)).json()
    acting = bearer(session["access_token"])
    for path in (detail, BASE + "/purchase-orders"):
        expected = await c.get(path, headers=actual)
        assert expected.status_code in (403, 404)
        assert (await c.get(path, headers=acting)).status_code == expected.status_code
    async with database.AsyncSessionLocal() as db:
        row = await db.scalar(
            select(ImpersonationSession).where(ImpersonationSession.target_id == users["carol"])
        )
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        await db.commit()
    assert (await c.get(ME, headers=acting)).status_code == 401
