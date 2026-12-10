"""Unit tests for attendance haversine + punctuality + leave-day helpers (no DB)."""

from __future__ import annotations

import sys
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest

BACKEND = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND))

from attendance.models import PunctualityStatus  # noqa: E402
from attendance.report_util import (  # noqa: E402
    attendance_presence_stats,
    working_days_fraction,
)
from attendance.service import (  # noqa: E402
    apply_leave_days_to_balance,
    compute_leave_left,
    compute_punctuality,
    count_leave_days,
    count_leave_days_by_year,
    effective_geofence_m,
    haversine_m,
    hours_for_date,
    live_worked_minutes,
    sum_away_minutes,
    sum_closed_session_minutes,
    weekday_code,
    week_of_month,
)

HALF_SAT_POLICY = {
    "day_hours": {
        "MON": 8,
        "TUE": 8,
        "WED": 8,
        "THU": 8,
        "FRI": 8,
        "SAT": 4,
        "SUN": 0,
    },
    "saturday_off_weeks": [],
    "std_hours": 8,
}


def test_haversine_same_point_is_zero():
    assert haversine_m(23.0225, 72.5714, 23.0225, 72.5714) == pytest.approx(0.0, abs=1e-6)


def test_haversine_one_degree_latitude_about_111km():
    d = haversine_m(23.0, 72.0, 24.0, 72.0)
    assert d == pytest.approx(111_195.0, rel=0.01)


def test_haversine_is_symmetric():
    a = haversine_m(23.0, 72.0, 23.1, 72.2)
    b = haversine_m(23.1, 72.2, 23.0, 72.0)
    assert a == pytest.approx(b, rel=1e-9)


def test_effective_geofence_prefers_location_override():
    assert effective_geofence_m(50, 100) == 50
    assert effective_geofence_m(None, 100) == 100


def test_haversine_short_offset_under_100m():
    d = haversine_m(23.0225, 72.5714, 23.0230, 72.5714)
    assert 40 < d < 80
    assert d < 100


def test_weekday_code_monday():
    assert weekday_code(date(2026, 12, 7)) == "MON"


def test_week_of_month():
    assert week_of_month(date(2026, 12, 1)) == 1
    assert week_of_month(date(2026, 12, 8)) == 2
    assert week_of_month(date(2026, 12, 12)) == 2  # 2nd Saturday of Dec 2026
    assert week_of_month(date(2026, 12, 15)) == 3


def test_hours_for_date_half_saturday():
    assert hours_for_date(HALF_SAT_POLICY, date(2026, 12, 12)) == 4.0  # Sat
    assert hours_for_date(HALF_SAT_POLICY, date(2026, 12, 11)) == 8.0  # Fri
    assert hours_for_date(HALF_SAT_POLICY, date(2026, 12, 13)) == 0.0  # Sun


def test_hours_for_date_holiday_and_off_saturday():
    policy = {**HALF_SAT_POLICY, "saturday_off_weeks": [2]}
    assert hours_for_date(policy, date(2026, 12, 12), holiday_dates=set()) == 0.0
    assert hours_for_date(
        HALF_SAT_POLICY, date(2026, 12, 11), holiday_dates={date(2026, 12, 11)}
    ) == 0.0


def test_punctuality_saturday_four_hours():
    # Sat expected 4h, grace 30 → 210..270 minutes ON_TIME
    assert compute_punctuality(240, 4, 30) == PunctualityStatus.ON_TIME
    assert compute_punctuality(180, 4, 30) == PunctualityStatus.UNDERTIME  # 3h
    assert compute_punctuality(300, 4, 30) == PunctualityStatus.OVERTIME  # 5h


def test_punctuality_weekday_within_grace():
    assert compute_punctuality(480, 8, 30) == PunctualityStatus.ON_TIME
    assert compute_punctuality(449, 8, 30) == PunctualityStatus.UNDERTIME
    assert compute_punctuality(511, 8, 30) == PunctualityStatus.OVERTIME


HALF_SAT = SimpleNamespace(
    day_hours={
        "MON": 8,
        "TUE": 8,
        "WED": 8,
        "THU": 8,
        "FRI": 8,
        "SAT": 4,
        "SUN": 0,
    },
    saturday_off_weeks=[],
)


def test_working_days_mon_sat_half_saturday():
    assert working_days_fraction(HALF_SAT, date(2026, 12, 7), date(2026, 12, 12), set()) == 5.5


def test_absent_weighted_mon_sat_no_checkins():
    # Past week relative to today=next Monday → all 5.5 counted absent.
    mon, sat = date(2026, 12, 7), date(2026, 12, 12)
    stats = attendance_presence_stats(
        HALF_SAT,
        mon,
        sat,
        holiday_dates=set(),
        today=date(2026, 12, 14),
        present_dates=set(),
        leave_dates=set(),
        wfh_dates=set(),
    )
    assert stats["working_days"] == 5.5
    assert stats["present_days"] == 0.0
    assert stats["absent_days"] == 5.5


def test_tracking_start_mid_week_excludes_earlier_days():
    mon, sat = date(2026, 12, 7), date(2026, 12, 12)
    # Start tracking Wednesday → Wed–Sat = 1+1+1+0.5 = 3.5
    stats = attendance_presence_stats(
        HALF_SAT,
        mon,
        sat,
        holiday_dates=set(),
        tracking_start=date(2026, 12, 9),
        today=date(2026, 12, 14),
        present_dates=set(),
    )
    assert stats["working_days"] == 3.5
    assert stats["absent_days"] == 3.5


def test_today_not_counted_as_absent():
    mon, sat = date(2026, 12, 7), date(2026, 12, 12)
    # "Today" is Wednesday → Mon+Tue past only = 2.0 absent
    stats = attendance_presence_stats(
        HALF_SAT,
        mon,
        sat,
        holiday_dates=set(),
        today=date(2026, 12, 9),
        present_dates=set(),
    )
    assert stats["working_days"] == 5.5
    assert stats["absent_days"] == 2.0
    assert stats["present_days"] == 0.0


def test_two_sessions_sum_and_away():
    t0 = datetime(2026, 12, 10, 3, 30)  # 09:00 IST-ish UTC naive
    s1 = SimpleNamespace(
        check_in_at=t0,
        check_out_at=t0 + timedelta(hours=3),
    )
    s2 = SimpleNamespace(
        check_in_at=t0 + timedelta(hours=4),  # 1h away
        check_out_at=t0 + timedelta(hours=7),
    )
    assert sum_closed_session_minutes([s1, s2]) == 360.0  # 3h + 3h
    assert sum_away_minutes([s1, s2]) == 60.0
    # Open second session: live includes progress
    open_s2 = SimpleNamespace(check_in_at=s2.check_in_at, check_out_at=None)
    now = s2.check_in_at + timedelta(hours=2)
    assert live_worked_minutes([s1, open_s2], now=now) == 300.0  # 180 + 120


def test_mon_sat_leave_is_5_5_days():
    # Mon 2026-12-07 .. Sat 2026-12-12 with half Sat → 5 + 0.5
    days = count_leave_days(
        date(2026, 12, 7),
        date(2026, 12, 12),
        HALF_SAT_POLICY,
        set(),
    )
    assert days == Decimal("5.5")


def test_leave_excludes_holiday_and_fractional():
    days = count_leave_days(
        date(2026, 12, 7),
        date(2026, 12, 11),
        HALF_SAT_POLICY,
        {date(2026, 12, 9)},  # Wed holiday
    )
    assert days == Decimal("4")


def test_leave_second_saturday_off_counts_zero():
    policy = {**HALF_SAT_POLICY, "saturday_off_weeks": [2]}
    # Span Fri 11 – Sat 12 Dec 2026 (2nd Sat) → only Fri = 1.0
    days = count_leave_days(
        date(2026, 12, 11),
        date(2026, 12, 12),
        policy,
        set(),
    )
    assert days == Decimal("1")
    assert hours_for_date(policy, date(2026, 12, 12)) == 0.0


def test_half_day_on_saturday_rejected():
    with pytest.raises(ValueError, match="Saturday is already a half day"):
        count_leave_days(
            date(2026, 12, 12),
            date(2026, 12, 12),
            HALF_SAT_POLICY,
            set(),
            half_day=True,
        )


def test_half_day_on_weekday_is_half():
    days = count_leave_days(
        date(2026, 12, 8),
        date(2026, 12, 8),
        HALF_SAT_POLICY,
        set(),
        half_day=True,
    )
    assert days == Decimal("0.5")


def test_count_leave_days_by_year_crosses_new_year():
    # Wed 30 Dec 2026, Thu 31, Fri 1 Jan 2027 (Sat 2 off for hours=0 on Sun skipped)
    # 30–31 Dec = 2; 1 Jan = 1; Sat 2 Jan = 0.5 if included
    by_year = count_leave_days_by_year(
        date(2026, 12, 30),
        date(2027, 1, 2),
        HALF_SAT_POLICY,
        set(),
    )
    assert by_year[2026] == Decimal("2")
    assert by_year[2027] == Decimal("1.5")  # Fri 1 + Sat 2 (0.5)


def test_apply_leave_excess_becomes_unpaid():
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
