"""Unit tests for tasks.service helpers (no DB)."""

from __future__ import annotations

import sys
from datetime import datetime
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND))

from tasks.models import TaskPriority, TaskRecurrence  # noqa: E402
from tasks.service import (  # noqa: E402
    add_months,
    is_overdue,
    next_due_at,
    priority_sort_key,
)


def test_next_due_daily_weekly():
    due = datetime(2026, 12, 10, 10, 0, 0)
    assert next_due_at(due, TaskRecurrence.DAILY) == datetime(2026, 12, 11, 10, 0, 0)
    assert next_due_at(due, TaskRecurrence.WEEKLY) == datetime(2026, 12, 17, 10, 0, 0)
    assert next_due_at(due, TaskRecurrence.NONE) is None
    assert next_due_at(None, TaskRecurrence.DAILY) is None


def test_next_due_monthly_clamps_day():
    # Jan 31 + 1 month → Feb 28 (2026 is not a leap year)
    due = datetime(2026, 1, 31, 9, 30, 0)
    assert next_due_at(due, TaskRecurrence.MONTHLY) == datetime(2026, 2, 28, 9, 30, 0)
    assert add_months(datetime(2026, 3, 31, 12, 0, 0), 1) == datetime(
        2026, 4, 30, 12, 0, 0
    )


def test_is_overdue_logic():
    now = datetime(2026, 12, 10, 12, 0, 0)
    past = datetime(2026, 12, 9, 12, 0, 0)
    future = datetime(2026, 12, 11, 12, 0, 0)
    assert is_overdue(due_at=past, now=now) is True
    assert is_overdue(due_at=future, now=now) is False
    assert is_overdue(due_at=None, now=now) is False
    assert is_overdue(due_at=past, now=now, completed_at=now) is False


def test_priority_sort_key_order():
    assert priority_sort_key(TaskPriority.CRITICAL) < priority_sort_key(
        TaskPriority.HIGH
    )
    assert priority_sort_key(TaskPriority.HIGH) < priority_sort_key(TaskPriority.MEDIUM)
    assert priority_sort_key(TaskPriority.MEDIUM) < priority_sort_key(TaskPriority.LOW)
