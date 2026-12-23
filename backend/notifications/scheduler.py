"""APScheduler jobs for due-today / overdue task notifications.

Starts only when allowed (RUN_SCHEDULER + not uvicorn reloader parent).
Uses notification_scheduler_lock.last_run_ymd (IST) so the same job
cannot fire twice on the same calendar day even with multiple workers.
"""

from __future__ import annotations

import logging
import os
import sys
from datetime import datetime, time, timedelta, timezone
from typing import Optional

from sqlalchemy import and_, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from core.hidden import HiddenCtx, visible_link_clause
from core.timeutil import IST, UTC
from notifications.models import NotificationSchedulerLock, _utcnow_naive
from notifications.service import notify
from tasks.models import Task, TaskAutomation, TaskStatus

logger = logging.getLogger("notifications.scheduler")

_scheduler = None


def should_run_scheduler() -> bool:
    flag = (os.environ.get("RUN_SCHEDULER") or "").strip().lower()
    if flag in ("0", "false", "no", "off"):
        return False
    if flag in ("1", "true", "yes", "on"):
        return True
    # Auto: skip uvicorn --reload parent (child has WATCHFILES / spawned worker).
    # Reloader parent typically still has "reload" in argv and is not the serving process.
    argv = " ".join(sys.argv).lower()
    if "--reload" in argv:
        # Only the reloaded worker should run; uvicorn sets this in some versions.
        return os.environ.get("WERKZEUG_RUN_MAIN") == "true" or os.environ.get(
            "RUN_MAIN"
        ) == "true"
    return True


def _today_ist_ymd() -> str:
    return datetime.now(IST).date().isoformat()


def _ist_day_bounds_utc_naive(ymd: str):
    """Return [start, end) as naive UTC for an IST calendar day."""
    y, m, d = map(int, ymd.split("-"))
    start_ist = datetime(y, m, d, tzinfo=IST)
    end_ist = start_ist + timedelta(days=1)
    start = start_ist.astimezone(UTC).replace(tzinfo=None)
    end = end_ist.astimezone(UTC).replace(tzinfo=None)
    return start, end


async def _claim_job(session: AsyncSession, job_key: str, today_ymd: str) -> bool:
    """Return True if this process should run the job today (exclusive claim)."""
    # Postgres advisory lock scoped to this transaction/connection
    lock_id = abs(hash(job_key)) % 2_000_000_000
    got = (
        await session.execute(
            text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": lock_id}
        )
    ).scalar()
    if not got:
        return False
    row = await session.get(NotificationSchedulerLock, job_key)
    if row is None:
        row = NotificationSchedulerLock(job_key=job_key)
        session.add(row)
        await session.flush()
    if row.last_run_ymd == today_ymd:
        return False
    row.last_run_ymd = today_ymd
    row.updated_at = _utcnow_naive()
    session.add(row)
    await session.flush()
    return True


async def _open_task_statuses(session: AsyncSession):
    result = await session.execute(select(TaskStatus))
    done_ids = {
        s.id
        for s in result.scalars().all()
        if s.is_done or s.automation == TaskAutomation.COMPLETION
    }
    return done_ids


async def run_due_today_job(session_factory) -> None:
    today = _today_ist_ymd()
    async with session_factory() as session:
        if not await _claim_job(session, "tasks_due_today", today):
            await session.rollback()
            logger.info("due_today skipped (already ran or locked) %s", today)
            return
        done_ids = await _open_task_statuses(session)
        start, end = _ist_day_bounds_utc_naive(today)
        stmt = select(Task).where(
            Task.completed_at.is_(None),
            Task.due_at.is_not(None),
            Task.due_at >= start,
            Task.due_at < end,
            # Nobody gets reminders for tasks of hidden projects.
            visible_link_clause(Task.project_id, HiddenCtx()),
        )
        if done_ids:
            stmt = stmt.where(Task.status_id.notin_(list(done_ids)))
        tasks = list((await session.execute(stmt)).scalars().all())
        for t in tasks:
            await notify(
                session,
                t.assignee_id,
                "Due today",
                f"{t.code}: {t.title}",
                link_type="task",
                link_id=t.code or t.id,
                actor_id=None,
            )
        await session.commit()
        logger.info("due_today notified %s tasks", len(tasks))


async def run_overdue_job(session_factory) -> None:
    today = _today_ist_ymd()
    async with session_factory() as session:
        if not await _claim_job(session, "tasks_overdue", today):
            await session.rollback()
            logger.info("overdue skipped (already ran or locked) %s", today)
            return
        done_ids = await _open_task_statuses(session)
        start_today, _ = _ist_day_bounds_utc_naive(today)
        now = _utcnow_naive()
        stmt = select(Task).where(
            Task.completed_at.is_(None),
            Task.due_at.is_not(None),
            Task.due_at < now,
            visible_link_clause(Task.project_id, HiddenCtx()),
        )
        if done_ids:
            stmt = stmt.where(Task.status_id.notin_(list(done_ids)))
        tasks = list((await session.execute(stmt)).scalars().all())
        for t in tasks:
            await notify(
                session,
                t.assignee_id,
                "Overdue",
                f"{t.code}: {t.title}",
                link_type="task",
                link_id=t.code or t.id,
                actor_id=None,
            )
        await session.commit()
        logger.info("overdue notified %s tasks", len(tasks))


def start_scheduler(session_factory) -> Optional[object]:
    global _scheduler
    if not should_run_scheduler():
        logger.info("Notification scheduler not started (guard)")
        return None
    try:
        from apscheduler.schedulers.asyncio import AsyncIOScheduler
        from apscheduler.triggers.cron import CronTrigger
    except ImportError:
        logger.warning("apscheduler not installed — due/overdue notifications disabled")
        return None

    if _scheduler is not None:
        return _scheduler

    sched = AsyncIOScheduler(timezone="Asia/Kolkata")

    async def _due():
        await run_due_today_job(session_factory)

    async def _overdue():
        await run_overdue_job(session_factory)

    sched.add_job(
        _due,
        CronTrigger(hour=8, minute=30, timezone="Asia/Kolkata"),
        id="tasks_due_today",
        replace_existing=True,
    )
    sched.add_job(
        _overdue,
        CronTrigger(hour=9, minute=30, timezone="Asia/Kolkata"),
        id="tasks_overdue",
        replace_existing=True,
    )
    sched.start()
    _scheduler = sched
    logger.info("Notification scheduler started (due 08:30 IST, overdue 09:30 IST)")
    return sched


def stop_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        try:
            _scheduler.shutdown(wait=False)
        except Exception:
            pass
        _scheduler = None
