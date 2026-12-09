"""Pure attendance helpers (unit-tested; no DB I/O)."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Dict, Iterable, Set

from attendance.geo import effective_geofence_m, haversine_m
from attendance.models import PunctualityStatus

__all__ = [
    "haversine_m",
    "effective_geofence_m",
    "compute_punctuality",
    "weekday_code",
    "count_leave_days",
    "count_leave_days_by_year",
    "apply_leave_days_to_balance",
    "compute_leave_left",
]

_DOW = ("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN")


def compute_punctuality(
    worked_minutes: float,
    std_hours: float,
    grace_min: int,
) -> PunctualityStatus:
    """Compare worked minutes to standard hours ± grace.

    UNDERTIME if short by more than grace_min,
    OVERTIME if long by more than grace_min,
    otherwise ON_TIME.
    """
    expected = float(std_hours) * 60.0
    grace = float(grace_min)
    if worked_minutes < expected - grace:
        return PunctualityStatus.UNDERTIME
    if worked_minutes > expected + grace:
        return PunctualityStatus.OVERTIME
    return PunctualityStatus.ON_TIME


def weekday_code(day: date) -> str:
    """Return MON..SUN for a calendar date (Python Monday=0)."""
    return _DOW[day.weekday()]


def count_leave_days_by_year(
    start: date,
    end: date,
    working_days: Iterable[str],
    holiday_dates: Set[date],
    half_day: bool = False,
) -> Dict[int, Decimal]:
    """Chargeable leave days grouped by calendar year of each working day.

    Cross-year ranges (e.g. 30 Dec → 2 Jan) split used/unpaid across year balances.
    half_day requires start == end and yields {year: 0.5} when that day is chargeable.
    """
    if end < start:
        raise ValueError("end_date must be on or after start_date")
    if half_day and start != end:
        raise ValueError("half_day requires start_date == end_date")

    allowed = {str(d).upper() for d in working_days}
    by_year: Dict[int, Decimal] = {}
    cursor = start
    while cursor <= end:
        if weekday_code(cursor) in allowed and cursor not in holiday_dates:
            by_year[cursor.year] = by_year.get(cursor.year, Decimal("0")) + Decimal("1")
        cursor += timedelta(days=1)

    if half_day:
        if not by_year:
            return {}
        # Single-day half leave: replace the 1.0 with 0.5 for that year.
        year = start.year
        return {year: Decimal("0.5")}
    return by_year


def count_leave_days(
    start: date,
    end: date,
    working_days: Iterable[str],
    holiday_dates: Set[date],
    half_day: bool = False,
) -> Decimal:
    """Count chargeable leave days in [start, end].

    Excludes weekdays not in policy.working_days and any date in holiday_dates.
    half_day requires start == end and yields 0.5 when that day is otherwise chargeable,
    else 0.
    """
    by_year = count_leave_days_by_year(
        start, end, working_days, holiday_dates, half_day=half_day
    )
    total = sum(by_year.values(), Decimal("0"))
    return total


def compute_leave_left(quota: float, earned: float, used: float) -> float:
    """Remaining paid leave; never negative."""
    return max(0.0, float(quota) + float(earned) - float(used))


def apply_leave_days_to_balance(
    *,
    used: float,
    unpaid: float,
    quota: float,
    earned: float,
    days: float,
    counts_against_quota: bool,
    is_paid: bool,
) -> tuple[float, float]:
    """Apply an approved leave to (used, unpaid).

    Quota-counting types: used += min(days, remaining); unpaid += days - that.
    Non-quota + unpaid (is_paid=false): unpaid += days; used unchanged.
    Non-quota + paid: neither used nor unpaid changes.
    """
    days_f = float(days)
    used_f = float(used)
    unpaid_f = float(unpaid)
    if days_f <= 0:
        return used_f, unpaid_f

    if not counts_against_quota:
        if not is_paid:
            return used_f, unpaid_f + days_f
        return used_f, unpaid_f

    remaining = compute_leave_left(quota, earned, used_f)
    to_used = min(days_f, remaining)
    to_unpaid = days_f - to_used
    return used_f + to_used, unpaid_f + to_unpaid