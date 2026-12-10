"""Pure attendance helpers (unit-tested; no DB I/O)."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Set

from attendance.geo import effective_geofence_m, haversine_m
from attendance.models import PunctualityStatus

__all__ = [
    "haversine_m",
    "effective_geofence_m",
    "compute_punctuality",
    "weekday_code",
    "week_of_month",
    "hours_for_date",
    "derive_working_days_and_std",
    "count_leave_days",
    "count_leave_days_by_year",
    "apply_leave_days_to_balance",
    "compute_leave_left",
    "sum_closed_session_minutes",
    "sum_away_minutes",
    "live_worked_minutes",
]

_DOW = ("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN")

_DEFAULT_DAY_HOURS = {
    "MON": 8.0,
    "TUE": 8.0,
    "WED": 8.0,
    "THU": 8.0,
    "FRI": 8.0,
    "SAT": 4.0,
    "SUN": 0.0,
}


def compute_punctuality(
    worked_minutes: float,
    expected_hours: float,
    grace_min: int,
) -> PunctualityStatus:
    """Compare worked minutes to expected hours for that day ± grace.

    UNDERTIME if short by more than grace_min,
    OVERTIME if long by more than grace_min,
    otherwise ON_TIME.
    """
    expected = float(expected_hours) * 60.0
    grace = float(grace_min)
    if worked_minutes < expected - grace:
        return PunctualityStatus.UNDERTIME
    if worked_minutes > expected + grace:
        return PunctualityStatus.OVERTIME
    return PunctualityStatus.ON_TIME


def _session_bounds(sess: Any) -> tuple[Optional[datetime], Optional[datetime]]:
    return getattr(sess, "check_in_at", None), getattr(sess, "check_out_at", None)


def sum_closed_session_minutes(sessions: Sequence[Any]) -> float:
    """Sum (check_out − check_in) for sessions that are closed."""
    total = 0.0
    for sess in sessions:
        cin, cout = _session_bounds(sess)
        if cin is not None and cout is not None and cout >= cin:
            total += (cout - cin).total_seconds() / 60.0
    return round(total, 2)


def sum_away_minutes(sessions: Sequence[Any]) -> float:
    """Gaps between consecutive sessions: next.check_in − prev.check_out."""
    ordered = sorted(
        [s for s in sessions if getattr(s, "check_in_at", None) is not None],
        key=lambda s: s.check_in_at,
    )
    total = 0.0
    for prev, nxt in zip(ordered, ordered[1:]):
        prev_out = getattr(prev, "check_out_at", None)
        nxt_in = getattr(nxt, "check_in_at", None)
        if prev_out is None or nxt_in is None:
            continue
        gap = (nxt_in - prev_out).total_seconds() / 60.0
        if gap > 0:
            total += gap
    return round(total, 2)


def live_worked_minutes(
    sessions: Sequence[Any], *, now: Optional[datetime] = None
) -> float:
    """Closed sessions + open session progress to now (if any)."""
    total = sum_closed_session_minutes(sessions)
    if now is None:
        return total
    for sess in sessions:
        cin, cout = _session_bounds(sess)
        if cin is not None and cout is None and now >= cin:
            total += (now - cin).total_seconds() / 60.0
    return round(total, 2)


def weekday_code(day: date) -> str:
    """Return MON..SUN for a calendar date (Python Monday=0)."""
    return _DOW[day.weekday()]


def week_of_month(day: date) -> int:
    """1–5 week-of-month by day-of-month: 1–7=1st, 8–14=2nd, …"""
    return (day.day - 1) // 7 + 1


def _policy_day_hours(policy: Any) -> Dict[str, float]:
    raw = getattr(policy, "day_hours", None)
    if isinstance(raw, Mapping):
        return {str(k).upper(): float(v or 0) for k, v in raw.items()}
    if isinstance(policy, Mapping) and "day_hours" in policy:
        return {str(k).upper(): float(v or 0) for k, v in (policy["day_hours"] or {}).items()}
    # Legacy fallback: working_days + std_hours
    std = float(getattr(policy, "std_hours", None) or (policy.get("std_hours") if isinstance(policy, Mapping) else 8) or 8)
    working = getattr(policy, "working_days", None)
    if working is None and isinstance(policy, Mapping):
        working = policy.get("working_days")
    working = [str(d).upper() for d in (working or [])]
    hours = {d: 0.0 for d in _DOW}
    for d in working:
        if d in hours:
            hours[d] = std
    return hours


def _policy_saturday_off_weeks(policy: Any) -> Set[int]:
    raw = getattr(policy, "saturday_off_weeks", None)
    if raw is None and isinstance(policy, Mapping):
        raw = policy.get("saturday_off_weeks")
    out: Set[int] = set()
    for w in raw or []:
        try:
            n = int(w)
        except (TypeError, ValueError):
            continue
        if 1 <= n <= 5:
            out.add(n)
    return out


def derive_working_days_and_std(day_hours: Mapping[str, Any]) -> tuple[list[str], float]:
    """working_days = days with hours > 0; std_hours = max hours (fallback 8)."""
    hours = {str(k).upper(): float(v or 0) for k, v in (day_hours or {}).items()}
    working = [d for d in _DOW if hours.get(d, 0) > 0]
    std = max((hours.get(d, 0.0) for d in _DOW), default=0.0) or 8.0
    return working, float(std)


def hours_for_date(
    policy: Any,
    day: date,
    *,
    holiday_dates: Optional[Set[date]] = None,
) -> float:
    """Scheduled work hours for a calendar date.

    0 on holidays; 0 on a Saturday whose week-of-month is in saturday_off_weeks;
    else day_hours[weekday].
    """
    if holiday_dates and day in holiday_dates:
        return 0.0
    code = weekday_code(day)
    if code == "SAT":
        off = _policy_saturday_off_weeks(policy)
        if week_of_month(day) in off:
            return 0.0
    hours = _policy_day_hours(policy)
    return float(hours.get(code, 0.0) or 0.0)


def count_leave_days_by_year(
    start: date,
    end: date,
    policy: Any,
    holiday_dates: Set[date],
    half_day: bool = False,
) -> Dict[int, Decimal]:
    """Fractional leave days by year: hours_for_date / std_hours per date.

    half_day on a full-day (hours == std_hours) → 0.5.
    half_day on a Saturday (already shorter than std) is rejected.
    """
    if end < start:
        raise ValueError("end_date must be on or after start_date")
    if half_day and start != end:
        raise ValueError("half_day requires start_date == end_date")

    _, std_hours = derive_working_days_and_std(_policy_day_hours(policy))
    if std_hours <= 0:
        std_hours = 8.0

    if half_day:
        hrs = hours_for_date(policy, start, holiday_dates=holiday_dates)
        if hrs <= 0:
            return {}
        if weekday_code(start) == "SAT":
            raise ValueError("Saturday is already a half day")
        return {start.year: Decimal("0.5")}

    by_year: Dict[int, Decimal] = {}
    cursor = start
    while cursor <= end:
        hrs = hours_for_date(policy, cursor, holiday_dates=holiday_dates)
        if hrs > 0:
            frac = Decimal(str(hrs)) / Decimal(str(std_hours))
            by_year[cursor.year] = by_year.get(cursor.year, Decimal("0")) + frac
        cursor += timedelta(days=1)
    return by_year


def count_leave_days(
    start: date,
    end: date,
    policy: Any,
    holiday_dates: Set[date],
    half_day: bool = False,
) -> Decimal:
    """Total fractional leave days in [start, end]."""
    by_year = count_leave_days_by_year(
        start, end, policy, holiday_dates, half_day=half_day
    )
    return sum(by_year.values(), Decimal("0"))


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
