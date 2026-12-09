"""Geofence helpers (haversine distance in meters)."""

from __future__ import annotations

import math


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two WGS84 points, in meters."""
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def effective_geofence_m(location_geofence_m: int | None, policy_geofence_m: int) -> int:
    """Per-location override if set; otherwise policy default."""
    if location_geofence_m is not None:
        return int(location_geofence_m)
    return int(policy_geofence_m)
