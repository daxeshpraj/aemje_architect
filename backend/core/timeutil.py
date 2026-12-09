"""IST day helpers. Persist datetimes in UTC; compute attendance days in Asia/Kolkata."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Tuple
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
UTC = timezone.utc


def now_ist() -> datetime:
    """Current time as timezone-aware datetime in Asia/Kolkata."""
    return datetime.now(IST)


def today_ist() -> date:
    """Today's calendar date in Asia/Kolkata."""
    return now_ist().date()


def to_ist(dt: datetime) -> datetime:
    """Convert a datetime to Asia/Kolkata.

    Naive values are treated as UTC (storage convention).
    """
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(IST)


def ist_day_bounds(day: date) -> Tuple[datetime, datetime]:
    """Return (utc_start, utc_end) for an IST calendar day.

    utc_start is inclusive start of day; utc_end is exclusive start of next day,
    both as timezone-aware UTC datetimes suitable for DB range filters.
    """
    start_ist = datetime.combine(day, time.min, tzinfo=IST)
    end_ist = start_ist + timedelta(days=1)
    return start_ist.astimezone(UTC), end_ist.astimezone(UTC)
