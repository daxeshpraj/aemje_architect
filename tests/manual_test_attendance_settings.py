"""
Manual smoke tests for attendance-admin settings APIs.
Never prints tokens or passwords. Cleans up created rows; restores policy.
"""
from __future__ import annotations

import getpass
import os
import sys
from datetime import date

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")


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

    results: list[tuple[str, str, str, str]] = []
    created_location_id: str | None = None
    created_holiday_id: str | None = None
    created_leave_type_id: str | None = None
    inactive_leave_type_id: str | None = None
    policy_before: dict | None = None

    def record(check: str, expected: str, got: str, ok: bool) -> None:
        results.append((check, expected, got, "PASS" if ok else "FAIL"))

    try:
        # --- Policy GET/PUT (admin) ---
        r = requests.get(f"{BASE}/api/attendance/policy", headers=admin_h, timeout=30)
        record("admin GET /attendance/policy", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            policy_before = r.json()
            put_body = {
                "geofence_m": policy_before["geofence_m"],
                "grace_min": policy_before["grace_min"],
                "require_selfie": policy_before["require_selfie"],
            }
            # Toggle grace_min temporarily then restore later.
            put_body["grace_min"] = int(policy_before["grace_min"]) + 1
            r2 = requests.put(
                f"{BASE}/api/attendance/policy",
                headers=admin_h,
                json=put_body,
                timeout=30,
            )
            record("admin PUT /attendance/policy", "200", str(r2.status_code), r2.status_code == 200)
            if r2.status_code == 200:
                got_grace = r2.json().get("grace_min")
                record(
                    "admin PUT policy grace_min updated",
                    str(put_body["grace_min"]),
                    str(got_grace),
                    got_grace == put_body["grace_min"],
                )

        # --- Locations CRUD ---
        loc_payload = {
            "name": "__test_office_manual__",
            "address": "Test Address",
            "latitude": 23.0225,
            "longitude": 72.5714,
            "geofence_m": 150,
        }
        r = requests.post(
            f"{BASE}/api/attendance/locations",
            headers=admin_h,
            json=loc_payload,
            timeout=30,
        )
        record("admin POST /attendance/locations", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            created_location_id = r.json()["id"]
            record(
                "location lat preserved",
                str(loc_payload["latitude"]),
                str(r.json().get("latitude")),
                r.json().get("latitude") == loc_payload["latitude"],
            )
            record(
                "location geofence_m round-trip",
                str(loc_payload["geofence_m"]),
                str(r.json().get("geofence_m")),
                r.json().get("geofence_m") == loc_payload["geofence_m"],
            )

        if created_location_id:
            r = requests.put(
                f"{BASE}/api/attendance/locations/{created_location_id}",
                headers=admin_h,
                json={"geofence_m": 200},
                timeout=30,
            )
            record(
                "admin PUT location geofence_m",
                "200",
                str(r.status_code),
                r.status_code == 200,
            )
            if r.status_code == 200:
                record(
                    "location geofence_m after PUT",
                    "200",
                    str(r.json().get("geofence_m")),
                    r.json().get("geofence_m") == 200,
                )

        r = requests.get(f"{BASE}/api/attendance/locations", headers=admin_h, timeout=30)
        record("admin GET /attendance/locations", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200 and created_location_id:
            ids = [x["id"] for x in r.json()]
            record(
                "created location listed",
                "present",
                "present" if created_location_id in ids else "missing",
                created_location_id in ids,
            )

        if created_location_id:
            r = requests.put(
                f"{BASE}/api/attendance/locations/{created_location_id}",
                headers=admin_h,
                json={"name": "__test_office_manual_upd__", "latitude": 12.97},
                timeout=30,
            )
            record("admin PUT /attendance/locations/{id}", "200", str(r.status_code), r.status_code == 200)

            r = requests.get(
                f"{BASE}/api/attendance/locations/{created_location_id}",
                headers=admin_h,
                timeout=30,
            )
            record("admin GET /attendance/locations/{id}", "200", str(r.status_code), r.status_code == 200)

        # Invalid lat should 422
        r = requests.post(
            f"{BASE}/api/attendance/locations",
            headers=admin_h,
            json={"name": "bad", "latitude": 99, "longitude": 0},
            timeout=30,
        )
        record("admin POST location invalid lat", "422", str(r.status_code), r.status_code == 422)

        # --- Holidays CRUD ---
        holiday_day = date(2099, 12, 31).isoformat()
        r = requests.post(
            f"{BASE}/api/attendance/holidays",
            headers=admin_h,
            json={"date": holiday_day, "name": "__test_holiday__", "is_optional": True},
            timeout=30,
        )
        record("admin POST /attendance/holidays", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            created_holiday_id = r.json()["id"]
            record(
                "holiday date field",
                holiday_day,
                str(r.json().get("date")),
                str(r.json().get("date")) == holiday_day,
            )

        r = requests.get(
            f"{BASE}/api/attendance/holidays",
            headers=admin_h,
            params={"year": 2099},
            timeout=30,
        )
        record("admin GET /attendance/holidays?year=2099", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200 and created_holiday_id:
            ids = [x["id"] for x in r.json()]
            record(
                "holiday in year filter",
                "present",
                "present" if created_holiday_id in ids else "missing",
                created_holiday_id in ids,
            )

        if created_holiday_id:
            r = requests.put(
                f"{BASE}/api/attendance/holidays/{created_holiday_id}",
                headers=admin_h,
                json={"name": "__test_holiday_upd__", "is_optional": False},
                timeout=30,
            )
            record("admin PUT /attendance/holidays/{id}", "200", str(r.status_code), r.status_code == 200)

        # --- Leave types CRUD ---
        r = requests.post(
            f"{BASE}/api/attendance/leave-types",
            headers=admin_h,
            json={
                "name": "__test_leave_type__",
                "is_paid": False,
                "counts_against_quota": False,
                "is_active": True,
            },
            timeout=30,
        )
        record("admin POST /attendance/leave-types", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            created_leave_type_id = r.json()["id"]

        r = requests.get(f"{BASE}/api/attendance/leave-types", headers=admin_h, timeout=30)
        record("admin GET /attendance/leave-types", "200", str(r.status_code), r.status_code == 200)

        if created_leave_type_id:
            r = requests.put(
                f"{BASE}/api/attendance/leave-types/{created_leave_type_id}",
                headers=admin_h,
                json={"name": "__test_leave_type_upd__"},
                timeout=30,
            )
            record("admin PUT /attendance/leave-types/{id}", "200", str(r.status_code), r.status_code == 200)

        # --- STAFF: readable GETs return limited fields; writes / admin detail still 403 ---
        EMPLOYEE_POLICY_KEYS = {
            "require_selfie",
            "day_hours",
            "saturday_off_weeks",
            "grace_min",
            "direct_wfh",
        }

        r = requests.get(f"{BASE}/api/attendance/policy", headers=staff_h, timeout=30)
        record("staff GET /attendance/policy", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            keys = set(r.json().keys())
            record(
                "staff policy fields limited",
                str(sorted(EMPLOYEE_POLICY_KEYS)),
                str(sorted(keys)),
                keys == EMPLOYEE_POLICY_KEYS,
            )

        r = requests.get(f"{BASE}/api/attendance/locations", headers=staff_h, timeout=30)
        record("staff GET /attendance/locations", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            locs = r.json()
            ok_shape = all(set(x.keys()) == {"id", "name"} for x in locs)
            record(
                "staff locations id+name only",
                "id,name",
                "ok" if ok_shape else f"keys={[sorted(x.keys()) for x in locs[:3]]}",
                ok_shape,
            )

        r_in = requests.post(
            f"{BASE}/api/attendance/leave-types",
            headers=admin_h,
            json={
                "name": "__test_leave_type_inactive__",
                "is_paid": False,
                "counts_against_quota": False,
                "is_active": False,
            },
            timeout=30,
        )
        if r_in.status_code == 200:
            inactive_leave_type_id = r_in.json()["id"]

        r = requests.get(f"{BASE}/api/attendance/leave-types", headers=staff_h, timeout=30)
        record("staff GET /attendance/leave-types", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            types = r.json()
            all_active = all(x.get("is_active") is True for x in types)
            record(
                "staff leave-types active only",
                "all active",
                "all active" if all_active else "inactive present",
                all_active,
            )
            if inactive_leave_type_id:
                ids = [x["id"] for x in types]
                record(
                    "staff leave-types hides inactive",
                    "absent",
                    "absent" if inactive_leave_type_id not in ids else "present",
                    inactive_leave_type_id not in ids,
                )

        staff_forbidden = [
            ("PUT", "/api/attendance/policy", {"grace_min": 30}),
            ("POST", "/api/attendance/locations", {"name": "x", "latitude": 0, "longitude": 0}),
            ("GET", "/api/attendance/holidays", None),
            ("POST", "/api/attendance/holidays", {"date": "2099-01-01", "name": "x"}),
            ("POST", "/api/attendance/leave-types", {"name": "__staff_should_fail__"}),
        ]
        if created_location_id:
            staff_forbidden.append(("GET", f"/api/attendance/locations/{created_location_id}", None))
            staff_forbidden.append(
                ("PUT", f"/api/attendance/locations/{created_location_id}", {"name": "nope"})
            )
            staff_forbidden.append(("DELETE", f"/api/attendance/locations/{created_location_id}", None))
        if created_holiday_id:
            staff_forbidden.append(("GET", f"/api/attendance/holidays/{created_holiday_id}", None))
            staff_forbidden.append(
                ("PUT", f"/api/attendance/holidays/{created_holiday_id}", {"name": "nope"})
            )
            staff_forbidden.append(("DELETE", f"/api/attendance/holidays/{created_holiday_id}", None))
        if created_leave_type_id:
            staff_forbidden.append(("GET", f"/api/attendance/leave-types/{created_leave_type_id}", None))
            staff_forbidden.append(
                ("PUT", f"/api/attendance/leave-types/{created_leave_type_id}", {"name": "nope"})
            )
            staff_forbidden.append(("DELETE", f"/api/attendance/leave-types/{created_leave_type_id}", None))

        for method, path, body in staff_forbidden:
            if method == "GET":
                resp = requests.get(f"{BASE}{path}", headers=staff_h, timeout=30)
            elif method == "POST":
                resp = requests.post(f"{BASE}{path}", headers=staff_h, json=body, timeout=30)
            elif method == "PUT":
                resp = requests.put(f"{BASE}{path}", headers=staff_h, json=body, timeout=30)
            else:
                resp = requests.delete(f"{BASE}{path}", headers=staff_h, timeout=30)
            record(f"staff {method} {path}", "403", str(resp.status_code), resp.status_code == 403)

    finally:
        # Cleanup created rows; restore policy. Never leave test data behind.
        if created_location_id:
            requests.delete(
                f"{BASE}/api/attendance/locations/{created_location_id}",
                headers=admin_h,
                timeout=30,
            )
        if created_holiday_id:
            requests.delete(
                f"{BASE}/api/attendance/holidays/{created_holiday_id}",
                headers=admin_h,
                timeout=30,
            )
        if created_leave_type_id:
            requests.delete(
                f"{BASE}/api/attendance/leave-types/{created_leave_type_id}",
                headers=admin_h,
                timeout=30,
            )
        if inactive_leave_type_id:
            requests.delete(
                f"{BASE}/api/attendance/leave-types/{inactive_leave_type_id}",
                headers=admin_h,
                timeout=30,
            )
        if policy_before is not None:
            restore = {
                "geofence_m": policy_before["geofence_m"],
                "require_selfie": policy_before["require_selfie"],
                "approve_visits": policy_before["approve_visits"],
                "checkout_approval": policy_before["checkout_approval"],
                "working_days": policy_before["working_days"],
                "std_hours": policy_before["std_hours"],
                "grace_min": policy_before["grace_min"],
                "annual_leave_quota": policy_before["annual_leave_quota"],
                "leave_credit": policy_before["leave_credit"],
                "optional_holidays": policy_before["optional_holidays"],
                "auto_leave": policy_before["auto_leave"],
                "direct_wfh": policy_before["direct_wfh"],
            }
            if "day_hours" in policy_before:
                restore["day_hours"] = policy_before["day_hours"]
            if "saturday_off_weeks" in policy_before:
                restore["saturday_off_weeks"] = policy_before["saturday_off_weeks"]
            requests.put(
                f"{BASE}/api/attendance/policy",
                headers=admin_h,
                json=restore,
                timeout=30,
            )

    # Print results
    width = max(len(c[0]) for c in results) if results else 10
    print()
    for check, expected, got, status in results:
        print(f"{check:<{width}} | {expected:<6} | {got:<6} | {status}")
    failed = sum(1 for r in results if r[3] == "FAIL")
    print(f"\n{len(results) - failed}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
