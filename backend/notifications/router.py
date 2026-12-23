"""Notifications API — /notifications."""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.deps import get_current_user, get_session
from core.hidden import HiddenCtx, get_hidden_ctx, visible_notification_clause
from notifications.models import Notification, _utcnow_naive
from notifications.schemas import (
    NotificationCountOut,
    NotificationListOut,
    NotificationOut,
)

router = APIRouter(prefix="/notifications", tags=["notifications"])


def _out(row: Notification) -> NotificationOut:
    return NotificationOut(
        id=row.id,
        title=row.title,
        body=row.body,
        link_type=row.link_type,
        link_id=row.link_id,
        created_at=row.created_at,
        read_at=row.read_at,
        is_read=row.read_at is not None,
    )


@router.get("", response_model=NotificationListOut)
async def list_notifications(
    unread: Optional[int] = Query(default=None, description="1 = unread only"),
    limit: int = Query(default=30, ge=1, le=100),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    conditions = [
        Notification.user_id == current_user.id,
        visible_notification_clause(ctx),
    ]
    if unread == 1:
        conditions.append(Notification.read_at.is_(None))
    elif unread == 0:
        conditions.append(Notification.read_at.is_not(None))

    stmt = (
        select(Notification)
        .where(*conditions)
        .order_by(Notification.created_at.desc())
        .limit(limit)
    )
    rows = list((await session.execute(stmt)).scalars().all())
    unread_count = (
        await session.execute(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.user_id == current_user.id,
                Notification.read_at.is_(None),
                visible_notification_clause(ctx),
            )
        )
    ).scalar() or 0
    return NotificationListOut(
        items=[_out(r) for r in rows],
        unread_count=int(unread_count),
    )


@router.get("/count", response_model=NotificationCountOut)
async def unread_count(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    n = (
        await session.execute(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.user_id == current_user.id,
                Notification.read_at.is_(None),
                visible_notification_clause(ctx),
            )
        )
    ).scalar() or 0
    return NotificationCountOut(unread=int(n))


@router.post("/{notification_id}/read", response_model=NotificationOut)
async def mark_read(
    notification_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    row = (
        await session.execute(
            select(Notification).where(
                Notification.id == notification_id,
                Notification.user_id == current_user.id,
                visible_notification_clause(ctx),
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    if row.read_at is None:
        row.read_at = _utcnow_naive()
        session.add(row)
        await session.commit()
        await session.refresh(row)
    return _out(row)


@router.post("/read-all")
async def mark_all_read(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    result = await session.execute(
        select(Notification).where(
            Notification.user_id == current_user.id,
            Notification.read_at.is_(None),
            visible_notification_clause(ctx),
        )
    )
    now = _utcnow_naive()
    n = 0
    for row in result.scalars().all():
        row.read_at = now
        session.add(row)
        n += 1
    await session.commit()
    return {"ok": True, "marked": n}
