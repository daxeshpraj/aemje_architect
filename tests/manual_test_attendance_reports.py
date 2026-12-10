"""
Read-only smoke tests for attendance reports (+ Excel).
Never prints tokens or passwords. Makes no data changes.
Do not start/restart servers.
"""
from __future__ import annotations

import getpass
import io
import os
import sys
from datetime import date, timedelta

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")

REPORT_PATHS = [
    "summary",
    "details",
    "leaves",
    "wfh",
    "leave-quota",
]


def require_env(name: str) -> str:
    val = os.environ.get(name, "").strip()
    if not val:
        raise SystemExit(f"Missing environment variable {name}")
    return val


def login(username: str, password: str) -> str:
    r = requests.post(
        f"{BASE}/api/auth/login",
        json={"username": username, "password": password},
        timeout=30,
    )
    if r.status_code != 200:
        raise SystemExit(f"Login failed for '{username}' HTTP {r.status_code}")
    token = r.json().get("access_token")
    if not token:
        raise SystemExit(f"No access_token for '{username}'")
    return token


def auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def me(token: str) -> dict:
    r = requests.get(f"{BASE}/api/auth/me", headers=auth_headers(token), timeout=30)
    if r.status_code != 200:
        raise SystemExit(f"/auth/me failed HTTP {r.status_code}")
    return r.json()


def monday_of_week_containing(d: date) -> date:
    return d - timedelta(days=d.weekday())


def is_valid_xlsx(content: bytes) -> bool:
    # ZIP/OOXML signature + openpyxl load
    if not content or content[:2] != b"PK":
        return False
    try:
        from openpyxl import load_workbook

        load_workbook(io.BytesIO(content))
        return True
    except Exception:
        return False


def main() -> int:
    admin_user = require_env("ADMIN_USER")
    manager_user = require_env("MANAGER_USER")
    staff_user = require_env("STAFF_USER")

    admin_pass = getpass.getpass(f"Password for {admin_user}: ")
    manager_pass = getpass.getpass(f"Password for {manager_user}: ")
    staff_pass = getpass.getpass(f"Password for {staff_user}: ")

    admin_token = login(admin_user, admin_pass)
    manager_token = login(manager_user, manager_pass)
    staff_token = login(staff_user, staff_pass)
    admin_pass = manager_pass = staff_pass = ""

    admin_h = auth_headers(admin_token)
    manager_h = auth_headers(manager_token)
    staff_h = auth_headers(staff_token)

    manager_me = me(manager_token)
    staff_me = me(staff_token)
    if not manager_me.get("has_direct_reports"):
        raise SystemExit("MANAGER_USER must have has_direct_reports=true")
    if staff_me.get("has_direct_reports"):
        raise SystemExit("STAFF_USER must NOT have direct reports")

    results: list[tuple[str, str, str, str]] = []

    def record(check: str, expected: str, got: str, ok: bool) -> None:
        results.append((check, expected, got, "PASS" if ok else "FAIL"))

    # Use a recent month window for API smoke
    today = date.today()
    start = today.replace(day=1)
    end = today
    year = today.year

    # Admin: each JSON report 200
    for path in REPORT_PATHS:
        params = {"year": year} if path == "leave-quota" else {"from": start.isoformat(), "to": end.isoformat()}
        r = requests.get(
            f"{BASE}/api/attendance/reports/{path}",
            headers=admin_h,
            params=params,
            timeout=60,
        )
        record(f"admin GET reports/{path}", "200", str(r.status_code), r.status_code == 200)

    # Admin: each xlsx valid
    for path in REPORT_PATHS:
        params = {"year": year} if path == "leave-quota" else {"from": start.isoformat(), "to": end.isoformat()}
        params["format"] = "xlsx"
        r = requests.get(
            f"{BASE}/api/attendance/reports/{path}",
            headers=admin_h,
            params=params,
            timeout=60,
        )
        ok = r.status_code == 200 and is_valid_xlsx(r.content)
        ctype = r.headers.get("Content-Type", "")
        record(
            f"admin xlsx reports/{path}",
            "200+xlsx",
            f"{r.status_code}/{ctype[:40]}",
            ok,
        )
        if path != "leave-quota" and r.status_code == 200:
            cd = r.headers.get("Content-Disposition", "")
            expected_name = f"attendance_{path}_{start.isoformat()}_{end.isoformat()}.xlsx"
            record(
                f"admin xlsx filename {path}",
                expected_name,
                cd,
                expected_name in cd,
            )

    # Manager: team only (subset of admin summary staff_ids)
    r_admin = requests.get(
        f"{BASE}/api/attendance/reports/summary",
        headers=admin_h,
        params={"from": start.isoformat(), "to": end.isoformat()},
        timeout=60,
    )
    r_mgr = requests.get(
        f"{BASE}/api/attendance/reports/summary",
        headers=manager_h,
        params={"from": start.isoformat(), "to": end.isoformat()},
        timeout=60,
    )
    record("manager GET summary", "200", str(r_mgr.status_code), r_mgr.status_code == 200)
    if r_admin.status_code == 200 and r_mgr.status_code == 200:
        admin_ids = {x.get("staff_id") for x in r_admin.json()}
        mgr_ids = {x.get("staff_id") for x in r_mgr.json()}
        record(
            "manager subset of admin",
            "subset",
            f"mgr={len(mgr_ids)} admin={len(admin_ids)}",
            mgr_ids <= admin_ids and len(mgr_ids) >= 1,
        )
        r_team = requests.get(f"{BASE}/api/attendance/my-team", headers=manager_h, timeout=30)
        if r_team.status_code == 200:
            team_ids = {x.get("id") for x in r_team.json()}
            record(
                "manager summary == my-team",
                "equal",
                f"sum={len(mgr_ids)} team={len(team_ids)}",
                mgr_ids == team_ids,
            )

    # Staff without reports → 403
    r = requests.get(
        f"{BASE}/api/attendance/reports/summary",
        headers=staff_h,
        params={"from": start.isoformat(), "to": end.isoformat()},
        timeout=30,
    )
    record("staff without reports → 403", "403", str(r.status_code), r.status_code == 403)

    # Working days Mon–Sat with half Saturday = 5.5
    # Prefer a known week: 2026-12-07 (Mon) .. 2026-12-12 (Sat)
    mon = date(2026, 12, 7)
    sat = date(2026, 12, 12)
    r = requests.get(
        f"{BASE}/api/attendance/reports/summary",
        headers=admin_h,
        params={"from": mon.isoformat(), "to": sat.isoformat()},
        timeout=60,
    )
    record("admin summary Mon–Sat week", "200", str(r.status_code), r.status_code == 200)
    if r.status_code == 200 and r.json():
        wd = r.json()[0].get("working_days")
        record(
            "working days Mon–Sat half Sat",
            "5.5",
            str(wd),
            float(wd) == 5.5,
        )
    else:
        # Fallback pure helper (still validates the calendar math used by the API)
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
        from types import SimpleNamespace

        from attendance.report_util import working_days_fraction

        policy = SimpleNamespace(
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
        wd = working_days_fraction(policy, mon, sat, set())
        record("working days Mon–Sat half Sat (helper)", "5.5", str(wd), float(wd) == 5.5)

    width = max((len(c[0]) for c in results), default=10)
    print()
    for check, expected, got, status in results:
        print(f"{check:<{width}} | {expected:<36} | {got:<40} | {status}")
    failed = sum(1 for row in results if row[3] == "FAIL")
    print(f"\n{len(results) - failed}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
