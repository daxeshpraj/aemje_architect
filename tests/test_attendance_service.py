"""Unit tests for attendance haversine + punctuality helpers (no DB)."""

from __future__ import annotations

import math
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND))

from attendance.models import PunctualityStatus  # noqa: E402
from attendance.service import (  # noqa: E402
    apply_leave_days_to_balance,
    compute_leave_left,
    compute_punctuality,
    count_leave_days,
    count_leave_days_by_year,
    effective_geofence_m,
    haversine_m,
    weekday_code,
)


def test_haversine_same_point_is_zero():
    assert haversine_m(23.0225, 72.5714, 23.0225, 72.5714) == pytest.approx(0.0, abs=1e-6)


def test_haversine_one_degree_latitude_about_111km():
    # 1° of latitude ≈ 111.195 km
    d = haversine_m(23.0, 72.0, 24.0, 72.0)
    assert d == pytest.approx(111_195.0, rel=0.01)


def test_haversine_is_symmetric():
    a = haversine_m(23.0, 72.0, 23.1, 72.2)
    b = haversine_m(23.1, 72.2, 23.0, 72.0)
    assert a == pytest.approx(b, rel=1e-9)


def test_effective_geofence_prefers_location_override():
    assert effective_geofence_m(50, 100) == 50
    assert effective_geofence_m(None, 100) == 100


def test_punctuality_on_time_within_grace():
    # 8h std, 30 min grace → 450..510 minutes is ON_TIME
    assert compute_punctuality(480, 8, 30) == PunctualityStatus.ON_TIME
    assert compute_punctuality(450, 8, 30) == PunctualityStatus.ON_TIME
    assert compute_punctuality(510, 8, 30) == PunctualityStatus.ON_TIME


def test_punctuality_undertime():
    assert compute_punctuality(449, 8, 30) == PunctualityStatus.UNDERTIME
    assert compute_punctuality(0, 8, 30) == PunctualityStatus.UNDERTIME


def test_punctuality_overtime():
    assert compute_punctuality(511, 8, 30) == PunctualityStatus.OVERTIME
    assert compute_punctuality(600, 8, 30) == PunctualityStatus.OVERTIME


def test_haversine_short_offset_under_100m():
    # ~0.0005° latitude ≈ 55 m
    d = haversine_m(23.0225, 72.5714, 23.0230, 72.5714)
    assert 40 < d < 80
    assert d < 100


def test_weekday_code_monday():
    from datetime import date

    assert weekday_code(date(2026, 12, 7)) == "MON"  # known Monday


def test_count_leave_days_excludes_weekend_and_holiday():
    from datetime import date
    from decimal import Decimal

    # Mon 2026-12-07 .. Fri 2026-12-11, holiday on Wed
    working = ["MON", "TUE", "WED", "THU", "FRI"]
    holidays = {date(2026, 12, 9)}
    days = count_leave_days(
        date(2026, 12, 7),
        date(2026, 12, 11),
        working,
        holidays,
    )
    assert days == Decimal("4")


def test_count_leave_days_half_day():
    from datetime import date
    from decimal import Decimal

    days = count_leave_days(
        date(2026, 12, 8),
        date(2026, 12, 8),
        ["MON", "TUE", "WED", "THU", "FRI"],
        set(),
        half_day=True,
    )
    assert days == Decimal("0.5")


def test_count_leave_days_half_day_rejects_range():
    from datetime import date

    with pytest.raises(ValueError):
        count_leave_days(
            date(2026, 12, 7),
            date(2026, 12, 8),
            ["MON", "TUE", "WED", "THU", "FRI"],
            set(),
            half_day=True,
        )


def test_apply_leave_excess_becomes_unpaid():
    # 23 used of 24 + 3-day leave → used 24, unpaid 2
    used, unpaid = apply_leave_days_to_balance(
        used=23,
        unpaid=0,
        quota=24,
        earned=0,
        days=3,
        counts_against_quota=True,
        is_paid=True,
    )
    assert used == 24
    assert unpaid == 2
    assert compute_leave_left(24, 0, used) == 0


def test_apply_unpaid_leave_type_only_increments_unpaid():
    used, unpaid = apply_leave_days_to_balance(
        used=5,
        unpaid=1,
        quota=24,
        earned=0,
        days=2,
        counts_against_quota=False,
        is_paid=False,
    )
    assert used == 5
    assert unpaid == 3


def test_compute_leave_left_never_negative():
    assert compute_leave_left(24, 0, 30) == 0
    assert compute_leave_left(24, 2, 10) == 16


def test_count_leave_days_by_year_crosses_new_year():
    """30 Dec 2026 (Wed) → 2 Jan 2027 (Sat), Mon–Fri: 2026 gets 2, 2027 gets 1."""
    from datetime import date
    from decimal import Decimal

    by_year = count_leave_days_by_year(
        date(2026, 12, 30),
        date(2027, 1, 2),
        ["MON", "TUE", "WED", "THU", "FRI"],
        set(),
    )
    assert by_year == {2026: Decimal("2"), 2027: Decimal("1")}
    assert count_leave_days(
        date(2026, 12, 30),
        date(2027, 1, 2),
        ["MON", "TUE", "WED", "THU", "FRI"],
        set(),
    ) == Decimal("3")


def test_apply_leave_days_split_per_year_balances():
    """Each year's slice applies used/unpaid against that year's remaining quota."""
    from datetime import date
    from decimal import Decimal

    by_year = count_leave_days_by_year(
        date(2026, 12, 30),
        date(2027, 1, 2),
        ["MON", "TUE", "WED", "THU", "FRI"],
        set(),
    )
    # 2026: 1 day left → used +1, unpaid +1 for the 2-day slice
    u26, p26 = apply_leave_days_to_balance(
        used=23,
        unpaid=0,
        quota=24,
        earned=0,
        days=float(by_year[2026]),
        counts_against_quota=True,
        is_paid=True,
    )
    assert u26 == 24 and p26 == 1
    # 2027: fresh quota → used +1, unpaid 0 for the 1-day slice
    u27, p27 = apply_leave_days_to_balance(
        used=0,
        unpaid=0,
        quota=24,
        earned=0,
        days=float(by_year[2027]),
        counts_against_quota=True,
        is_paid=True,
    )
    assert u27 == 1 and p27 == 0
    assert by_year[2026] == Decimal("2")
    assert by_year[2027] == Decimal("1")
