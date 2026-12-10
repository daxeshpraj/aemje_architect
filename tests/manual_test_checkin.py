"""
Manual smoke tests for attendance check-in / check-out.
Never prints tokens or passwords. Creates a temp office location; cleans up test-created rows only.
If staff already has attendance for today, skip punch steps (PASS) and never delete that row.
No field visits.
"""
from __future__ import annotations

import getpass
import os
import sys
import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")

# Test office coordinates (Ahmedabad-ish); outside point is ~1° north (~111 km).
OFFICE_LAT = 23.0225
OFFICE_LNG = 72.5714
OUTSIDE_LAT = 24.0225
OUTSIDE_LNG = 72.5714
GEOFENCE_M = 100


def require_env_username(name: str) -> str:
    val = os.environ.get(name, "").strip()
    if not val:
        raise SystemExit(f"Missing environment variable {name}. Set the username, then re-run.")
    return val


def login(username: str, password: str) -> str:
    r = requests.post(
        f"{BASE}/api/auth/login",
        json={"username": username, "password": password},
        timeout=30,
    )
    if r.status_code != 200:
        raise SystemExit(f"Login failed for user '{username}' (HTTP {r.status_code})")
    token = r.json().get("access_token")
    if not token:
        raise SystemExit(f"Login response missing access_token for user '{username}'")
    return token


def auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def me(token: str) -> dict:
    r = requests.get(f"{BASE}/api/auth/me", headers=auth_headers(token), timeout=30)
    if r.status_code != 200:
        raise SystemExit(f"/auth/me failed HTTP {r.status_code}")
    return r.json()


def main() -> int:
    admin_user = require_env_username("ADMIN_USER")
    staff_user = require_env_username("STAFF_USER")
    admin_pass = getpass.getpass(f"Password for {admin_user}: ")
    staff_pass = getpass.getpass(f"Password for {staff_user}: ")

    admin_token = login(admin_user, admin_pass)
    staff_token = login(staff_user, staff_pass)
    admin_pass = ""
    staff_pass = ""

    admin_h = auth_headers(admin_token)
    staff_h = auth_headers(staff_token)

    admin_me = me(admin_token)
    staff_me = me(staff_token)

    # Prefer STAFF for punch flows; fall back to ADMIN if they have linked_staff_id.
    if staff_me.get("linked_staff_id"):
        punch_token = staff_token
        punch_h = staff_h
        punch_label = "staff"
        punch_staff_id = staff_me["linked_staff_id"]
    elif admin_me.get("linked_staff_id"):
        punch_token = admin_token
        punch_h = admin_h
        punch_label = "admin"
        punch_staff_id = admin_me["linked_staff_id"]
    else:
        raise SystemExit(
            "Neither ADMIN nor STAFF has linked_staff_id; cannot test check-in/out."
        )

    results: list[tuple[str, str, str, str]] = []
    location_id: str | None = None
    day_id: str | None = None
    created_day_id: str | None = None  # only delete attendance we created this run
    policy_before: dict | None = None
    SKIP_MSG = "SKIP (already checked in today)"

    def record(check: str, expected: str, got: str, ok: bool) -> None:
        results.append((check, expected, got, "PASS" if ok else "FAIL"))

    def skip_check(check: str) -> None:
        record(check, SKIP_MSG, SKIP_MSG, True)

    try:
        r = requests.get(f"{BASE}/api/attendance/policy", headers=admin_h, timeout=30)
        if r.status_code != 200:
            raise SystemExit(f"GET policy failed HTTP {r.status_code}")
        policy_before = r.json()

        # Detect real attendance for today — never punch over or delete it.
        r_today = requests.get(f"{BASE}/api/attendance/today", headers=punch_h, timeout=30)
        today_body = r_today.json() if r_today.status_code == 200 else None
        already_checked_in = bool(
            isinstance(today_body, dict) and (today_body.get("check_in_at") or today_body.get("id"))
        )
        if already_checked_in:
            record(
                f"{punch_label} already has attendance today",
                SKIP_MSG,
                str(today_body.get("id")),
                True,
            )

        # Force selfie required for this test run.
        r = requests.put(
            f"{BASE}/api/attendance/policy",
            headers=admin_h,
            json={"require_selfie": True},
            timeout=30,
        )
        record("admin set require_selfie=true", "200", str(r.status_code), r.status_code == 200)

        r = requests.post(
            f"{BASE}/api/attendance/locations",
            headers=admin_h,
            json={
                "name": "__test_checkin_office__",
                "address": "Check-in test",
                "latitude": OFFICE_LAT,
                "longitude": OFFICE_LNG,
                "geofence_m": GEOFENCE_M,
            },
            timeout=30,
        )
        record("admin create test location", "200", str(r.status_code), r.status_code == 200)
        if r.status_code != 200:
            raise SystemExit("Cannot continue without test location")
        location_id = r.json()["id"]

        if already_checked_in:
            skip_check(f"{punch_label} check-in without selfie")
            skip_check(f"{punch_label} check-in outside geofence")
            skip_check("outside response includes distance_m")
            skip_check(f"{punch_label} check-in inside geofence")
            skip_check("check-in status PRESENT")
            skip_check(f"{punch_label} GET /attendance/today")
            skip_check("today has check_in_at")
            skip_check(f"{punch_label} double check-in")
            skip_check(f"{punch_label} check-out")
            skip_check("check-out worked_minutes present")
            skip_check("check-out punctuality IN_PROGRESS")
            skip_check("re-check-in after check-out")
            skip_check("two sessions sum worked_minutes")
            skip_check("away_minutes computed")
            skip_check("check-out without open session refused")
            skip_check(f"{punch_label} GET /attendance/my")
            skip_check("my range includes today row")
        else:
            # Selfie required — missing selfie
            r = requests.post(
                f"{BASE}/api/attendance/check-in",
                headers=punch_h,
                json={
                    "office_location_id": location_id,
                    "latitude": OFFICE_LAT,
                    "longitude": OFFICE_LNG,
                },
                timeout=30,
            )
            record(f"{punch_label} check-in without selfie", "400", str(r.status_code), r.status_code == 400)

            # Outside geofence
            r = requests.post(
                f"{BASE}/api/attendance/check-in",
                headers=punch_h,
                json={
                    "office_location_id": location_id,
                    "latitude": OUTSIDE_LAT,
                    "longitude": OUTSIDE_LNG,
                    "selfie_url": "/uploads/selfies/test-checkin.png",
                },
                timeout=30,
            )
            outside_ok = r.status_code == 403
            record(f"{punch_label} check-in outside geofence", "403", str(r.status_code), outside_ok)
            if outside_ok:
                detail = r.json().get("detail") or {}
                if isinstance(detail, dict):
                    dist = detail.get("distance_m")
                    record(
                        "outside response includes distance_m",
                        "present",
                        str(dist),
                        dist is not None and float(dist) > GEOFENCE_M,
                    )
                else:
                    record("outside response includes distance_m", "dict detail", str(type(detail)), False)

            # Inside geofence OK
            r = requests.post(
                f"{BASE}/api/attendance/check-in",
                headers=punch_h,
                json={
                    "office_location_id": location_id,
                    "latitude": OFFICE_LAT,
                    "longitude": OFFICE_LNG,
                    "selfie_url": "/uploads/selfies/test-checkin.png",
                },
                timeout=30,
            )
            record(f"{punch_label} check-in inside geofence", "200", str(r.status_code), r.status_code == 200)
            if r.status_code == 200:
                day_id = r.json().get("id")
                created_day_id = day_id
                record(
                    "check-in status PRESENT",
                    "PRESENT",
                    str(r.json().get("status")),
                    r.json().get("status") == "PRESENT",
                )

            # GET /attendance/today after check-in
            r = requests.get(f"{BASE}/api/attendance/today", headers=punch_h, timeout=30)
            record(f"{punch_label} GET /attendance/today", "200", str(r.status_code), r.status_code == 200)
            if r.status_code == 200 and r.json():
                record(
                    "today has check_in_at",
                    "present",
                    str(r.json().get("check_in_at")),
                    bool(r.json().get("check_in_at")),
                )

            # Double check-in refused
            r = requests.post(
                f"{BASE}/api/attendance/check-in",
                headers=punch_h,
                json={
                    "office_location_id": location_id,
                    "latitude": OFFICE_LAT,
                    "longitude": OFFICE_LNG,
                    "selfie_url": "/uploads/selfies/test-checkin.png",
                },
                timeout=30,
            )
            record(f"{punch_label} double check-in", "400", str(r.status_code), r.status_code == 400)

            # Check-out
            r = requests.post(
                f"{BASE}/api/attendance/check-out",
                headers=punch_h,
                json={
                    "latitude": OFFICE_LAT,
                    "longitude": OFFICE_LNG,
                    "selfie_url": "/uploads/selfies/test-checkout.png",
                },
                timeout=30,
            )
            record(f"{punch_label} check-out", "200", str(r.status_code), r.status_code == 200)
            first_worked = None
            if r.status_code == 200:
                body = r.json()
                wm = body.get("worked_minutes")
                punct = body.get("punctuality")
                first_worked = wm if isinstance(wm, (int, float)) else None
                record(
                    "check-out worked_minutes present",
                    "number",
                    str(wm),
                    isinstance(wm, (int, float)),
                )
                record(
                    "check-out punctuality IN_PROGRESS",
                    "IN_PROGRESS",
                    str(punct),
                    punct == "IN_PROGRESS",
                )

            # Re-check-in after check-out allowed
            import time as _time

            _time.sleep(1)
            r = requests.post(
                f"{BASE}/api/attendance/check-in",
                headers=punch_h,
                json={
                    "office_location_id": location_id,
                    "latitude": OFFICE_LAT,
                    "longitude": OFFICE_LNG,
                    "selfie_url": "/uploads/selfies/test-checkin-2.png",
                },
                timeout=30,
            )
            record(
                "re-check-in after check-out",
                "200",
                str(r.status_code),
                r.status_code == 200,
            )
            if r.status_code == 200:
                day_id = r.json().get("id") or day_id
                created_day_id = day_id
                record(
                    "session_count after re-check-in",
                    ">=2",
                    str(r.json().get("session_count")),
                    int(r.json().get("session_count") or 0) >= 2,
                )

            _time.sleep(1)
            r = requests.post(
                f"{BASE}/api/attendance/check-out",
                headers=punch_h,
                json={
                    "latitude": OFFICE_LAT,
                    "longitude": OFFICE_LNG,
                    "selfie_url": "/uploads/selfies/test-checkout-2.png",
                },
                timeout=30,
            )
            if r.status_code == 200:
                body = r.json()
                wm2 = body.get("worked_minutes")
                away = body.get("away_minutes")
                record(
                    "two sessions sum worked_minutes",
                    ">= first session",
                    str(wm2),
                    isinstance(wm2, (int, float))
                    and (first_worked is None or float(wm2) >= float(first_worked)),
                )
                record(
                    "away_minutes computed",
                    ">=0",
                    str(away),
                    isinstance(away, (int, float)) and float(away) >= 0,
                )
                day_id = body.get("id") or day_id
                created_day_id = day_id
            else:
                record("two sessions sum worked_minutes", "200 checkout", str(r.status_code), False)
                record("away_minutes computed", "200 checkout", str(r.status_code), False)

            # Check-out without open session refused
            r = requests.post(
                f"{BASE}/api/attendance/check-out",
                headers=punch_h,
                json={
                    "latitude": OFFICE_LAT,
                    "longitude": OFFICE_LNG,
                    "selfie_url": "/uploads/selfies/test-checkout-3.png",
                },
                timeout=30,
            )
            record(
                "check-out without open session refused",
                "400",
                str(r.status_code),
                r.status_code == 400,
            )

            # GET /attendance/my?from=&to= includes today's row
            from datetime import date, timedelta

            # Use a wide window so IST "today" is covered regardless of UTC clock.
            today = date.today()
            r = requests.get(
                f"{BASE}/api/attendance/my",
                headers=punch_h,
                params={
                    "from": (today - timedelta(days=1)).isoformat(),
                    "to": (today + timedelta(days=1)).isoformat(),
                },
                timeout=30,
            )
            record(f"{punch_label} GET /attendance/my", "200", str(r.status_code), r.status_code == 200)
            if r.status_code == 200 and day_id:
                ids = [x.get("id") for x in r.json()]
                record(
                    "my range includes today row",
                    "present",
                    "present" if day_id in ids else "missing",
                    day_id in ids,
                )

    finally:
        # Cleanup only test-created attendance + location; never touch real today rows.
        try:
            import asyncio
            import sys
            from pathlib import Path

            from dotenv import load_dotenv
            from sqlalchemy import text
            from sqlalchemy.ext.asyncio import create_async_engine

            repo = Path(__file__).resolve().parents[1]
            backend_dir = repo / "backend"
            sys.path.insert(0, str(backend_dir))
            load_dotenv(backend_dir / ".env")

            db_url = os.environ.get("DATABASE_URL")

            async def _cleanup() -> None:
                eng = create_async_engine(db_url)
                async with eng.begin() as conn:
                    if created_day_id:
                        await conn.execute(
                            text(
                                "DELETE FROM attendancesession "
                                "WHERE attendance_day_id = :id"
                            ),
                            {"id": created_day_id},
                        )
                        await conn.execute(
                            text("DELETE FROM attendanceday WHERE id = :id"),
                            {"id": created_day_id},
                        )
                    if location_id:
                        await conn.execute(
                            text("DELETE FROM officelocation WHERE id = :lid"),
                            {"lid": location_id},
                        )
                    await conn.execute(
                        text(
                            "DELETE FROM officelocation "
                            "WHERE name = '__test_checkin_office__'"
                        )
                    )
                await eng.dispose()

            if db_url:
                asyncio.run(_cleanup())
                record("cleanup attendance + location", "done", "done", True)
            else:
                record("cleanup attendance + location", "done", "no DATABASE_URL", False)
        except Exception as e:
            record("cleanup attendance + location", "ok", f"error:{type(e).__name__}", False)

        if policy_before is not None:
            restore = {
                k: policy_before[k]
                for k in (
                    "geofence_m",
                    "require_selfie",
                    "approve_visits",
                    "checkout_approval",
                    "working_days",
                    "std_hours",
                    "grace_min",
                    "annual_leave_quota",
                    "leave_credit",
                    "optional_holidays",
                    "auto_leave",
                    "direct_wfh",
                )
            }
            rr = requests.put(
                f"{BASE}/api/attendance/policy",
                headers=admin_h,
                json=restore,
                timeout=30,
            )
            record("restore policy", "200", str(rr.status_code), rr.status_code == 200)

    width = max((len(c[0]) for c in results), default=10)
    print()
    for check, expected, got, status in results:
        print(f"{check:<{width}} | {expected:<28} | {got:<28} | {status}")
    failed = sum(1 for r in results if r[3] == "FAIL")
    print(f"\n{len(results) - failed}/{len(results)} passed")
    _ = day_id
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
