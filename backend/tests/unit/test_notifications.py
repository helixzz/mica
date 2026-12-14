from uuid import uuid4

import pytest
from sqlalchemy import select

from app.models import NotificationCategory, NotificationSubscription, User, UserRole
from app.services import notifications as svc


async def _alice(db):
    return (await db.execute(select(User).where(User.username == "alice"))).scalar_one()


async def test_create_notification_writes_row(seeded_db_session):
    alice = await _alice(seeded_db_session)

    notification = await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="审批任务",
        body="请审批 PR-2026-0001",
        link_url="/approvals",
    )

    assert notification is not None
    assert notification.user_id == alice.id
    assert notification.title == "审批任务"
    assert notification.read_at is None


async def test_create_notification_returns_none_when_subscription_disabled(seeded_db_session):
    alice = await _alice(seeded_db_session)
    seeded_db_session.add(
        NotificationSubscription(
            user_id=alice.id,
            category=NotificationCategory.APPROVAL,
            in_app_enabled=False,
            email_enabled=False,
        )
    )
    await seeded_db_session.flush()

    notification = await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="muted",
    )

    assert notification is None


async def test_create_notification_resolves_callable_title(seeded_db_session):
    alice = await _alice(seeded_db_session)

    notification = await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.SYSTEM,
        title=lambda user: f"Hi {user.username if user else 'guest'}",
    )

    assert notification is not None
    assert notification.title == "Hi alice"


async def test_recent_notification_exists_false_without_biz_identifiers(seeded_db_session):
    alice = await _alice(seeded_db_session)

    result = await svc._recent_notification_exists(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        biz_type=None,
        biz_id=None,
    )

    assert result is False


async def test_create_notification_if_fresh_dedupes_recent_notifications(seeded_db_session):
    alice = await _alice(seeded_db_session)
    biz_id = uuid4()

    first = await svc._create_notification_if_fresh(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="请审批",
        biz_type="pr",
        biz_id=biz_id,
    )
    second = await svc._create_notification_if_fresh(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="重复通知",
        biz_type="pr",
        biz_id=biz_id,
    )

    assert first is not None
    assert second is None


async def test_list_notifications_and_count_unread_reflect_created_rows(seeded_db_session):
    alice = await _alice(seeded_db_session)
    await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="a",
    )
    await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.CONTRACT_EXPIRING,
        title="b",
    )

    rows = await svc.list_notifications(seeded_db_session, user_id=alice.id, limit=10)
    count = await svc.count_unread(seeded_db_session, user_id=alice.id)

    assert len(rows) >= 2
    assert count["total"] >= 2


async def test_mark_read_updates_selected_notifications(seeded_db_session):
    alice = await _alice(seeded_db_session)
    n1 = await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="mark-a",
    )
    n2 = await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="mark-b",
    )
    assert n1 is not None
    assert n2 is not None

    updated = await svc.mark_read(
        seeded_db_session,
        user_id=alice.id,
        notification_ids=[n1.id, n2.id],
    )

    assert updated == 2


async def test_get_subscriptions_returns_defaults_for_missing_rows(seeded_db_session):
    alice = await _alice(seeded_db_session)

    rows = await svc.get_subscriptions(seeded_db_session, user_id=alice.id)

    assert len(rows) == len(NotificationCategory)
    approval = next(row for row in rows if row.category == NotificationCategory.APPROVAL)
    assert approval.in_app_enabled is True
    assert approval.email_enabled is False


async def test_upsert_subscription_persists_and_updates_preference(seeded_db_session):
    alice = await _alice(seeded_db_session)

    created = await svc.upsert_subscription(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.PAYMENT_PENDING,
        in_app_enabled=False,
        email_enabled=True,
    )
    updated = await svc.upsert_subscription(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.PAYMENT_PENDING,
        in_app_enabled=True,
        email_enabled=False,
    )
    stored = (
        await seeded_db_session.execute(
            select(NotificationSubscription).where(
                NotificationSubscription.user_id == alice.id,
                NotificationSubscription.category == NotificationCategory.PAYMENT_PENDING,
            )
        )
    ).scalar_one()

    assert updated.id == created.id
    assert stored.in_app_enabled is True
    assert stored.email_enabled is False


@pytest.mark.skip(reason="references non-existent API - needs rewrite")
async def test_list_notifications_for_user_returns_list(seeded_db_session):
    alice = await _alice(seeded_db_session)
    items = await svc.list_notifications_for_user(seeded_db_session, alice)
    assert isinstance(items, list)


@pytest.mark.skip(reason="references non-existent API - needs rewrite")
async def test_get_unread_count_returns_int(seeded_db_session):
    alice = await _alice(seeded_db_session)
    count = await svc.get_unread_count(seeded_db_session, alice)
    assert isinstance(count, int)
    assert count >= 0


@pytest.mark.skip(reason="references non-existent API - needs rewrite")
async def test_create_notification_feishu_category(seeded_db_session):
    alice = await _alice(seeded_db_session)
    notification = await svc.create_notification(
        seeded_db_session,
        category=NotificationCategory.APPROVAL_ESCALATED.value,
        title="Feishu test",
        body="Body text",
        recipient_ids=[alice.id],
    )
    assert notification is not None
    assert notification.title == "Feishu test"


async def test_bulk_notify_role_creates_notifications(seeded_db_session):
    admin = (
        (await seeded_db_session.execute(select(User).where(User.role == UserRole.ADMIN.value)))
        .scalars()
        .first()
    )

    results = await svc.bulk_notify_role(
        seeded_db_session,
        role=UserRole.ADMIN,
        company_id=admin.company_id,
        category=NotificationCategory.SYSTEM,
        title="Bulk test",
        body="This is a bulk notification test.",
    )
    assert isinstance(results, list)
    assert len(results) >= 1


async def test_mark_all_read(seeded_db_session):
    alice = await _alice(seeded_db_session)
    await svc.create_notification(
        seeded_db_session,
        user_id=alice.id,
        category=NotificationCategory.SYSTEM,
        title="Test mark all",
        body="Should be marked read",
    )
    await svc.mark_read(seeded_db_session, all=True, user_id=alice.id)
    unread = await svc.count_unread(seeded_db_session, user_id=alice.id)
    assert unread["total"] == 0


async def test_admin_notification_deliveries_outbox_list_and_manual_retry(
    seeded_db_session, monkeypatch
):
    from app.api.v1.admin import list_notification_deliveries, retry_notification_delivery
    from app.models import (
        Notification,
        NotificationChannel,
        NotificationDelivery,
        NotificationDeliveryStatus,
    )

    db = seeded_db_session
    alice = await _alice(db)
    admin = (
        (await db.execute(select(User).where(User.role == UserRole.ADMIN.value))).scalars().first()
    )

    notif = Notification(
        user_id=alice.id,
        category=NotificationCategory.APPROVAL,
        title="新审批任务: 测试显示审批消息",
        body="test",
    )
    db.add(notif)
    await db.flush()

    failed_delivery = NotificationDelivery(
        notification_id=notif.id,
        channel=NotificationChannel.FEISHU.value,
        status=NotificationDeliveryStatus.FAILED.value,
        attempts=1,
        last_error="feishu.api_error: 230001 invalid receive_id",
    )
    db.add(failed_delivery)
    await db.commit()

    resp = await list_notification_deliveries(
        user=admin,
        db=db,
        status_filter="failed",
        channel=None,
        user_id=None,
        q="230001",
        limit=30,
        offset=0,
    )
    assert resp.failed_count >= 1
    assert any(i.id == failed_delivery.id and i.last_error for i in resp.items)

    async def fake_send(_session, _user, _card):
        return {"data": {"message_id": "om_retry_test_001"}}

    monkeypatch.setattr(svc, "_send_feishu_card", fake_send)

    retried = await retry_notification_delivery(failed_delivery.id, user=admin, db=db)
    assert retried.status == NotificationDeliveryStatus.SENT.value
    assert retried.message_id == "om_retry_test_001"
    assert retried.attempts == 2
    assert retried.last_error is None
