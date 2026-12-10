"""Pure helpers for the tasks feature (no DB I/O)."""

from __future__ import annotations

import calendar
from datetime import datetime, timedelta
from typing import Optional

from tasks.models import TaskPriority, TaskRecurrence

PRIORITY_SORT_KEY = {
    TaskPriority.CRITICAL: 0,
    TaskPriority.HIGH: 1,
    TaskPriority.MEDIUM: 2,
    TaskPriority.LOW: 3,
}


def add_months(dt: datetime, months: int = 1) -> datetime:
    """Add calendar months, clamping day to the last day of the target month."""
    month_index = dt.month - 1 + months
    year = dt.year + month_index // 12
    month = month_index % 12 + 1
    day = min(dt.day, calendar.monthrange(year, month)[1])
    return dt.replace(year=year, month=month, day=day)


def next_due_at(
    due_at: Optional[datetime],
    recurrence: TaskRecurrence,
) -> Optional[datetime]:
    """Shift due_at by the recurrence interval. None if no due date or NONE."""
    if due_at is None or recurrence == TaskRecurrence.NONE:
        return None
    if recurrence == TaskRecurrence.DAILY:
        return due_at + timedelta(days=1)
    if recurrence == TaskRecurrence.WEEKLY:
        return due_at + timedelta(weeks=1)
    if recurrence == TaskRecurrence.MONTHLY:
        return add_months(due_at, 1)
    return None


def is_overdue(
    *,
    due_at: Optional[datetime],
    now: datetime,
    completed_at: Optional[datetime] = None,
) -> bool:
    """True when due_at is in the past and the task is not completed."""
    if completed_at is not None:
        return False
    if due_at is None:
        return False
    return due_at < now


def priority_sort_key(priority: TaskPriority | str) -> int:
    if isinstance(priority, str):
        try:
            priority = TaskPriority(priority)
        except ValueError:
            return 99
    return PRIORITY_SORT_KEY.get(priority, 99)
