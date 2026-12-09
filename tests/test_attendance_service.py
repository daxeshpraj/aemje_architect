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
    compute_punctuality,
    effective_geofence_m,
    haversine_m,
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
