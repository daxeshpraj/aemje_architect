"""Pure attendance helpers (unit-tested; no DB I/O)."""

from __future__ import annotations

from attendance.geo import effective_geofence_m, haversine_m
from attendance.models import PunctualityStatus

__all__ = [
    "haversine_m",
    "effective_geofence_m",
    "compute_punctuality",
]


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
