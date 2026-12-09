"""
Manual smoke tests for module permission guards.
Never prints tokens or passwords. Does not mutate data or permission settings.

Page → module gates mirror Frontend App.js PageWrapper / RoleManagement.js.
"""
from __future__ import annotations

import getpass
import os
import sys
from typing import Callable

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")

# Canonical module ids from RoleManagement.js (also used as App.js page gates where noted).
ROLE_MODULES = {
    "dashboard",
    "inquiries",
    "projects",
    "customer-payments",
    "vendors",
    "vendor-payments",
    "vendors-menu",  # RoleManagement label: Loose Agency Expenses; App.js also Agency group id
    "staff-menu",
    "partner-menu",
    "attendance",
    "attendance-admin",
    "tasks",
    "tasks-admin",
    "personal-loans",
    "general-expenses",
    "service-expenses",
    "reports",
    "user-management",
    "role-management",
    "master-settings",
    "database-backup",
}

# App.js PageWrapper gate for each page id (group ids gate child pages where noted).
PAGE_GATE = {
    "dashboard": "dashboard",  # UI always allowed; financials still need dashboard module
    "projects": "projects",
    "billing": "projects",
    "inquiries": "inquiries",
    "customer-payments": "customer-payments",
    "vendors": "vendors",
    "vendor-payments": "vendor-payments",
    "loose-expenses": "vendors-menu",
    "employees": "staff-menu",
    "staff-advances": "staff-menu",
    "staff-cash": "staff-menu",
    "staff-accounts": "staff-menu",
    "partner-master": "partner-menu",
    "partner-ledger": "partner-menu",
    "partner-profit-sharing": "partner-menu",
    "my-attendance": "attendance",
    "attendance-live": "attendance-admin",
    "attendance-approvals": "attendance-admin",
    "attendance-reports": "attendance-admin",
    "workplace-settings": "attendance-admin",
    "my-tasks": "tasks",
    "my-reviews": "tasks",
    "all-tasks": "tasks-admin",
    "task-settings": "tasks-admin",
    "personal-loans": "personal-loans",
    "general-expenses": "general-expenses",
    "service-expenses": "service-expenses",
    "reports": "reports",
    "user-management": "user-management",
    "role-management": "role-management",
    "master-settings": "master-settings",
    "database-backup": "database-backup",
}

# Representative READ endpoint per page-gate module (owning module API).
# should_allow(enabled_set) uses the same ids the backend Depends on.
MODULE_READS: list[tuple[str, str, str, Callable[[set[str]], bool]]] = [
    # Dashboard endpoint is any logged-in; financials are field-level.
    ("dashboard", "GET", "/api/analytics/dashboard", lambda e: True),
    ("projects", "GET", "/api/additional-work", lambda e: "projects" in e),
    ("inquiries", "GET", "/api/inquiries", lambda e: "inquiries" in e),
    (
        "customer-payments",
        "GET",
        "/api/customer-payments",
        lambda e: bool(e & {"customer-payments", "projects", "reports"}),
    ),
    (
        "vendors",
        "GET",
        "/api/vendors",
        lambda e: bool(e & {"vendors", "vendor-payments", "projects", "reports"}),
    ),
    (
        "vendor-payments",
        "GET",
        "/api/vendor-payments",
        lambda e: bool(e & {"vendor-payments", "reports"}),
    ),
    ("vendors-menu", "GET", "/api/loose-expenses", lambda e: "vendors-menu" in e),
    (
        "staff-menu",
        "GET",
        "/api/staff-transactions",
        lambda e: bool(e & {"staff-menu", "partner-menu"}),
    ),
    (
        "partner-menu",
        "GET",
        "/api/partner-shares/completed-projects",
        lambda e: "partner-menu" in e,
    ),
    ("personal-loans", "GET", "/api/personal-loans", lambda e: "personal-loans" in e),
    ("general-expenses", "GET", "/api/general-expenses", lambda e: "general-expenses" in e),
    ("service-expenses", "GET", "/api/service-expenses", lambda e: "service-expenses" in e),
    (
        "reports",
        "GET",
        "/api/vendor-payments",
        lambda e: bool(e & {"vendor-payments", "reports"}),
    ),
]

# Shared lookup GETs — same require_any_module sets as backend.
SHARED_LOOKUPS: list[tuple[str, str, str, Callable[[set[str]], bool]]] = [
    (
        "shared:/projects",
        "GET",
        "/api/projects",
        lambda e: bool(
            e
            & {
                "projects",
                "vendor-payments",
                "customer-payments",
                "vendors-menu",
                "staff-menu",
                "partner-menu",
                "reports",
            }
        ),
    ),
    (
        "shared:/vendors",
        "GET",
        "/api/vendors",
        lambda e: bool(e & {"vendors", "vendor-payments", "projects", "reports"}),
    ),
    (
        "shared:/customers",
        "GET",
        "/api/customers",
        lambda e: bool(e & {"customer-payments", "inquiries"}),
    ),
    (
        "shared:/staff",
        "GET",
        "/api/staff",
        lambda e: bool(e & {"staff-menu", "partner-menu", "user-management"}),
    ),
]

# WRITE probes only for disabled owning modules (invalid body on purpose).
MODULE_WRITES: list[tuple[str, str, str, dict]] = [
    ("projects", "POST", "/api/projects", {}),
    ("inquiries", "POST", "/api/inquiries", {}),
    ("customer-payments", "POST", "/api/customer-payments", {}),
    ("vendors", "POST", "/api/vendors", {}),
    ("vendor-payments", "POST", "/api/vendor-payments", {}),
    ("vendors-menu", "POST", "/api/loose-expenses", {}),
    ("staff-menu", "POST", "/api/staff", {}),
    ("partner-menu", "POST", "/api/partner-shares", {}),
    ("personal-loans", "POST", "/api/personal-loans", {}),
    ("general-expenses", "POST", "/api/general-expenses", {}),
    ("service-expenses", "POST", "/api/service-expenses", {}),
]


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


def call(method: str, path: str, token: str, json_body=None) -> int:
    r = requests.request(
        method,
        f"{BASE}{path}",
        headers=auth_headers(token),
        json=json_body,
        timeout=30,
    )
    return r.status_code


def enabled_modules_for_role(admin_token: str, role: str = "STAFF") -> set[str]:
    r = requests.get(
        f"{BASE}/api/permissions",
        headers=auth_headers(admin_token),
        timeout=30,
    )
    if r.status_code != 200:
        raise SystemExit(f"GET /api/permissions failed (HTTP {r.status_code})")
    enabled = set()
    for row in r.json():
        if str(row.get("role", "")).upper() != role.upper():
            continue
        if not row.get("is_enabled"):
            continue
        mid = row.get("module_id")
        if mid:
            enabled.add(mid)
    # Only canonical ids affect expectations (legacy finance-menu etc. ignored for gating).
    return enabled


def verdict(got: int, should_allow: bool, *, write: bool = False) -> str:
    if write:
        if should_allow:
            return "SKIP"
        if got == 403:
            return "PASS"
        # 422 means validation ran before permission — FAIL
        return "FAIL"
    expect = 200 if should_allow else 403
    return "PASS" if got == expect else "FAIL"


def print_table(rows: list[tuple[str, str, str, str, str]]) -> None:
    headers = ("Endpoint", "Method", "Staff should", "Got", "PASS/FAIL")
    widths = [max(len(headers[i]), max((len(r[i]) for r in rows), default=0)) for i in range(5)]
    fmt = " | ".join(f"{{:<{w}}}" for w in widths)
    print(fmt.format(*headers))
    print("-+-".join("-" * w for w in widths))
    for r in rows:
        print(fmt.format(*r))


def main() -> int:
    admin_user = require_env_username("ADMIN_USER")
    staff_user = require_env_username("STAFF_USER")

    admin_pass = getpass.getpass(f"Password for {admin_user}: ")
    staff_pass = getpass.getpass(f"Password for {staff_user}: ")

    admin_token = login(admin_user, admin_pass)
    staff_token = login(staff_user, staff_pass)

    enabled_all = enabled_modules_for_role(admin_token, "STAFF")
    enabled = enabled_all & ROLE_MODULES
    legacy = sorted(enabled_all - ROLE_MODULES)
    print(f"STAFF enabled (canonical): {', '.join(sorted(enabled)) or '(none)'}")
    if legacy:
        print(f"STAFF enabled (legacy ignored for gates): {', '.join(legacy)}")
    print("Page gates:", ", ".join(f"{p}→{g}" for p, g in sorted(PAGE_GATE.items())))
    print()

    rows: list[tuple[str, str, str, str, str]] = []
    pass_count = 0
    fail_count = 0

    def add_row(endpoint: str, method: str, should: bool, got: int, result: str) -> None:
        nonlocal pass_count, fail_count
        should_s = "200" if should else "403"
        if result == "PASS":
            pass_count += 1
        elif result == "FAIL":
            fail_count += 1
        rows.append((endpoint, method, should_s, str(got), result))

    print("Admin read checks...")
    admin_fail = 0
    for label, method, path, _pred in MODULE_READS + SHARED_LOOKUPS:
        got = call(method, path, admin_token)
        ok = got == 200
        if not ok:
            admin_fail += 1
            fail_count += 1
        else:
            pass_count += 1
        rows.append((f"admin:{label}", method, "200", str(got), "PASS" if ok else "FAIL"))

    print("Staff module reads...")
    for label, method, path, pred in MODULE_READS:
        should = pred(enabled)
        got = call(method, path, staff_token)
        add_row(path, method, should, got, verdict(got, should))

    print("Staff shared lookups...")
    for label, method, path, pred in SHARED_LOOKUPS:
        should = pred(enabled)
        got = call(method, path, staff_token)
        add_row(f"{path} ({label})", method, should, got, verdict(got, should))

    print("Staff writes on disabled modules...")
    for label, method, path, body in MODULE_WRITES:
        if label in enabled:
            continue
        got = call(method, path, staff_token, json_body=body)
        result = verdict(got, should_allow=False, write=True)
        if result == "PASS":
            pass_count += 1
        else:
            fail_count += 1
        rows.append((f"{path} [write/{label}]", method, "403", str(got), result))

    print()
    print_table(rows)
    print()
    total = pass_count + fail_count
    print(f"Summary: {pass_count}/{total} PASS, {fail_count} FAIL")
    if admin_fail:
        print(f"Admin read failures: {admin_fail}")
    return 1 if fail_count else 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("\nInterrupted", file=sys.stderr)
        raise SystemExit(130)
