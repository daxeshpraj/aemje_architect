"""
Read-only smoke tests for GET /attendance/live.
Never prints tokens or passwords. Makes no data changes.
Do not start/restart servers.
"""
from __future__ import annotations

import getpass
import os
import sys

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")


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


def main() -> int:
    admin_user = require_env("ADMIN_USER")
    manager_user = require_env("MANAGER_USER")
    # Staff with attendance but no direct reports (expect 403 on /live)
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

    # Admin sees all active staff
    r = requests.get(f"{BASE}/api/attendance/live", headers=admin_h, timeout=30)
    record("admin GET /live", "200", str(r.status_code), r.status_code == 200)
    admin_body = r.json() if r.status_code == 200 else {}
    admin_ids = {row.get("staff_id") for row in admin_body.get("rows") or []}
    admin_totals = admin_body.get("totals") or {}
    record(
        "admin totals keys",
        "total/present/absent/on_leave/wfh/off",
        ",".join(sorted(admin_totals.keys())),
        set(admin_totals) >= {"total", "present", "absent", "on_leave", "wfh", "off"},
    )
    if admin_totals:
        summed = (
            int(admin_totals.get("present", 0))
            + int(admin_totals.get("absent", 0))
            + int(admin_totals.get("on_leave", 0))
            + int(admin_totals.get("wfh", 0))
            + int(admin_totals.get("off", 0))
        )
        record(
            "admin counts sum to total",
            str(admin_totals.get("total")),
            str(summed),
            summed == int(admin_totals.get("total", -1)),
        )
        record(
            "admin rows == total",
            str(admin_totals.get("total")),
            str(len(admin_ids)),
            len(admin_ids) == int(admin_totals.get("total", -1)),
        )

    # Manager sees only team (subset of admin; matches my-team)
    r = requests.get(f"{BASE}/api/attendance/my-team", headers=manager_h, timeout=30)
    record("manager GET my-team", "200", str(r.status_code), r.status_code == 200)
    team_ids = {row.get("id") for row in (r.json() if r.status_code == 200 else [])}

    r = requests.get(f"{BASE}/api/attendance/live", headers=manager_h, timeout=30)
    record("manager GET /live", "200", str(r.status_code), r.status_code == 200)
    mgr_body = r.json() if r.status_code == 200 else {}
    mgr_ids = {row.get("staff_id") for row in mgr_body.get("rows") or []}
    mgr_totals = mgr_body.get("totals") or {}
    record(
        "manager rows == my-team",
        "equal",
        f"live={len(mgr_ids)} team={len(team_ids)}",
        mgr_ids == team_ids,
    )
    if admin_ids and mgr_ids:
        record(
            "manager subset of admin",
            "subset",
            "ok" if mgr_ids <= admin_ids else "not subset",
            mgr_ids <= admin_ids,
        )
    if mgr_totals:
        summed = (
            int(mgr_totals.get("present", 0))
            + int(mgr_totals.get("absent", 0))
            + int(mgr_totals.get("on_leave", 0))
            + int(mgr_totals.get("wfh", 0))
            + int(mgr_totals.get("off", 0))
        )
        record(
            "manager counts sum to total",
            str(mgr_totals.get("total")),
            str(summed),
            summed == int(mgr_totals.get("total", -1)),
        )

    # Staff without reports → 403
    r = requests.get(f"{BASE}/api/attendance/live", headers=staff_h, timeout=30)
    record("staff without reports → 403", "403", str(r.status_code), r.status_code == 403)

    width = max((len(c[0]) for c in results), default=10)
    print()
    for check, expected, got, status in results:
        print(f"{check:<{width}} | {expected:<36} | {got:<36} | {status}")
    failed = sum(1 for row in results if row[3] == "FAIL")
    print(f"\n{len(results) - failed}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
