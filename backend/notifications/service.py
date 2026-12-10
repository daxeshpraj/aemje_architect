"""notify() helper and attendance/task recipient lookups."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Iterable, List, Optional, Set

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from notifications.models import Notification


def _utcnow_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def notify(
    session: AsyncSession,
    user_id: Optional[str],
    title: str,
    body: str,
    *,
    link_type: str,
    link_id: str,
    actor_id: Optional[str] = None,
) -> Optional[Notification]:
    """Create one notification. Never notifies the actor who caused the event."""
    if not user_id:
        return None
    if actor_id and actor_id == user_id:
        return None
    row = Notification(
        user_id=user_id,
        title=(title or "").strip() or "Update",
        body=(body or "").strip() or "",
        link_type=link_type,
        link_id=str(link_id),
        created_at=_utcnow_naive(),
        read_at=None,
    )
    session.add(row)
    await session.flush()
    return row


async def notify_many(
    session: AsyncSession,
    user_ids: Iterable[str],
    title: str,
    body: str,
    *,
    link_type: str,
    link_id: str,
    actor_id: Optional[str] = None,
) -> List[Notification]:
    seen: Set[str] = set()
    out: List[Notification] = []
    for uid in user_ids:
        if not uid or uid in seen:
            continue
        seen.add(uid)
        row = await notify(
            session,
            uid,
            title,
            body,
            link_type=link_type,
            link_id=link_id,
            actor_id=actor_id,
        )
        if row:
            out.append(row)
    return out


async def user_ids_for_staff(
    session: AsyncSession, staff_id: Optional[str]
) -> List[str]:
    if not staff_id:
        return []
    from server import User

    result = await session.execute(
        select(User.id).where(User.linked_staff_id == staff_id)
    )
    return [r[0] for r in result.all()]


async def attendance_admin_user_ids(session: AsyncSession) -> List[str]:
    from server import PermissionMapping, User

    result = await session.execute(
        select(PermissionMapping.role).where(
            PermissionMapping.module_id == "attendance-admin",
            PermissionMapping.is_enabled.is_(True),
        )
    )
    roles = {r[0] for r in result.all()}
    if not roles:
        # Fallback: ADMIN role often has all modules
        roles = {"ADMIN"}
    result = await session.execute(select(User.id).where(User.role.in_(list(roles))))
    # Narrow to users who actually have the module when possible
    ids = [r[0] for r in result.all()]
    filtered: List[str] = []
    for uid in ids:
        user = await session.get(User, uid)
        if user is None:
            continue
        from core.deps import user_has_module

        if user.role == "ADMIN" or await user_has_module(
            session, user, "attendance-admin"
        ):
            filtered.append(uid)
    return filtered


async def leave_approver_user_ids(session: AsyncSession, staff_id: str) -> List[str]:
    """Reporting manager's user(s), else attendance-admins."""
    from server import Staff

    staff = await session.get(Staff, staff_id)
    if staff and staff.reports_to_staff_id:
        mgr_users = await user_ids_for_staff(session, staff.reports_to_staff_id)
        if mgr_users:
            return mgr_users
    return await attendance_admin_user_ids(session)
