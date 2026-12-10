"""
Manual smoke tests for leave / WFH / approvals / balance / WFH check-in bypass.
Never prints tokens or passwords. Cleans up rows created by this run only.
If staff already has attendance for today, skip punch/WFH-geofence steps (PASS) and never
delete or modify that attendance row.
No field visits.
"""
from __future__ import annotations

import getpass
import os
import sys
from datetime import date, timedelta

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")

OFFICE_LAT = 23.0225
OFFICE_LNG = 72.5714
OUTSIDE_LAT = 24.0225
OUTSIDE_LNG = 72.5714
GEOFENCE_M = 100
HOLIDAY_NAME = "__test_leave_holiday__"
OFFICE_NAME = "__test_leave_wfh_office__"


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


def next_monday_on_or_after(d: date) -> date:
    return d + timedelta(days=(7 - d.weekday()) % 7)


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

    staff_me = me(staff_token)
    punch_staff_id = staff_me.get("linked_staff_id")
    if not punch_staff_id:
        raise SystemExit("STAFF_USER has no linked_staff_id; cannot test leave/WFH.")

    results: list[tuple[str, str, str, str]] = []
    policy_before: dict | None = None
    balance_api_before: dict | None = None
    # year -> row snapshot; missing key means that year had no row before the test
    balance_db_before_by_year: dict[int, dict] = {}
    balance_years_created: set[int] = set()
    location_id: str | None = None
    holiday_id: str | None = None
    leave_ids: list[str] = []
    wfh_ids: list[str] = []
    day_id: str | None = None
    created_day_id: str | None = None  # only delete attendance we created this run
    leave_type_id: str | None = None
    unpaid_type_id: str | None = None
    SKIP_MSG = "SKIP (already checked in today)"

    # Fixed Mon–Fri window starting next Monday (IST-ish local date is fine for planning).
    week_start = next_monday_on_or_after(date.today() + timedelta(days=1))
    week_end = week_start + timedelta(days=4)  # Friday
    mid_week = week_start + timedelta(days=2)  # Wednesday → holiday
    half_day_date = week_start + timedelta(days=1)  # Tuesday
    deny_start = week_start + timedelta(days=14)
    deny_end = deny_start
    excess_start = week_start + timedelta(days=21)
    excess_end = excess_start + timedelta(days=1)  # Tue–Wed = 2 working days

    def record(check: str, expected: str, got: str, ok: bool) -> None:
        results.append((check, expected, got, "PASS" if ok else "FAIL"))

    def skip_check(check: str) -> None:
        record(check, SKIP_MSG, SKIP_MSG, True)

    try:
        r = requests.get(f"{BASE}/api/attendance/policy", headers=admin_h, timeout=30)
        if r.status_code != 200:
            raise SystemExit(f"GET policy failed HTTP {r.status_code}")
        policy_before = r.json()

        half_sat_hours = {
            "MON": 8,
            "TUE": 8,
            "WED": 8,
            "THU": 8,
            "FRI": 8,
            "SAT": 4,
            "SUN": 0,
        }
        mon_fri_hours = {**half_sat_hours, "SAT": 0}
        r = requests.put(
            f"{BASE}/api/attendance/policy",
            headers=admin_h,
            json={
                "day_hours": mon_fri_hours,
                "saturday_off_weeks": [],
                "direct_wfh": False,
                "require_selfie": True,
                "geofence_m": GEOFENCE_M,
            },
            timeout=30,
        )
        record("admin set Mon-Fri day_hours + direct_wfh=false", "200", str(r.status_code), r.status_code == 200)

        r = requests.get(f"{BASE}/api/attendance/leave-types", headers=admin_h, timeout=30)
        if r.status_code != 200 or not r.json():
            raise SystemExit("No leave types available")
        types = r.json()
        casual = next((t for t in types if t.get("name") == "Casual"), types[0])
        leave_type_id = casual["id"]
        unpaid_type = next((t for t in types if t.get("name") == "Unpaid"), None)
        unpaid_type_id = unpaid_type["id"] if unpaid_type else None
        record("resolve leave type", "present", casual.get("name", ""), bool(leave_type_id))

        # Snapshot LeaveBalance from DB BEFORE /balance (which may create the row).
        import asyncio
        from pathlib import Path

        from dotenv import load_dotenv
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import create_async_engine

        repo = Path(__file__).resolve().parents[1]
        backend_dir = repo / "backend"
        sys.path.insert(0, str(backend_dir))
        load_dotenv(backend_dir / ".env")
        db_url = os.environ.get("DATABASE_URL")

        async def _read_balance_row(year: int):
            eng = create_async_engine(db_url)
            async with eng.connect() as conn:
                r = await conn.execute(
                    text(
                        """
                        SELECT id, year, entitled, used, unpaid
                        FROM leavebalance
                        WHERE staff_id = :sid AND year = :y
                        """
                    ),
                    {"sid": punch_staff_id, "y": year},
                )
                row = r.mappings().first()
            await eng.dispose()
            return dict(row) if row else None

        years_touched = {week_start.year, excess_start.year}
        if db_url:
            for y in sorted(years_touched):
                snap = asyncio.run(_read_balance_row(y))
                if snap is not None:
                    balance_db_before_by_year[y] = snap
            print("LeaveBalance BEFORE:", balance_db_before_by_year or "(no rows)")

        # GET balance may create the row for week_start.year
        r = requests.get(
            f"{BASE}/api/attendance/balance",
            headers=staff_h,
            params={"year": week_start.year},
            timeout=30,
        )
        record("staff GET balance", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            balance_api_before = r.json()
        if db_url and week_start.year not in balance_db_before_by_year:
            balance_years_created.add(week_start.year)
            created = asyncio.run(_read_balance_row(week_start.year))
            print("LeaveBalance created by GET /balance:", created)

        # Holiday mid-week for day-count exclusion
        r = requests.post(
            f"{BASE}/api/attendance/holidays",
            headers=admin_h,
            json={"date": mid_week.isoformat(), "name": HOLIDAY_NAME, "is_optional": False},
            timeout=30,
        )
        record("admin create test holiday", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            holiday_id = r.json()["id"]

        # Apply Mon–Fri leave → 4 days (Wed holiday excluded)
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": week_start.isoformat(),
                "end_date": week_end.isoformat(),
                "half_day": False,
                "reason": "__test_leave_range__",
            },
            timeout=30,
        )
        record("apply leave Mon-Fri excl holiday", "200", str(r.status_code), r.status_code == 200)
        days_got = None
        if r.status_code == 200:
            leave_ids.append(r.json()["id"])
            days_got = r.json().get("days")
        record("leave days == 4", "4", str(days_got), float(days_got or -1) == 4.0)

        # Cancel Mon–Fri pending so fractional / Saturday tests can run
        if leave_ids:
            cid = leave_ids[-1]
            requests.delete(f"{BASE}/api/attendance/leaves/{cid}", headers=staff_h, timeout=30)
            leave_ids.remove(cid)

        # Mon–Sat half Saturday: week with Wed holiday → 4.5 (5.5 − 1)
        r = requests.put(
            f"{BASE}/api/attendance/policy",
            headers=admin_h,
            json={"day_hours": half_sat_hours, "saturday_off_weeks": []},
            timeout=30,
        )
        record("admin set half-Saturday hours", "200", str(r.status_code), r.status_code == 200)
        sat = week_start + timedelta(days=5)
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": week_start.isoformat(),
                "end_date": sat.isoformat(),
                "reason": "__test_mon_sat__",
            },
            timeout=30,
        )
        record("apply Mon-Sat leave", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            leave_ids.append(r.json()["id"])
            mon_sat_days = float(r.json().get("days") or -1)
            record(
                "Mon-Sat leave days == 4.5 (excl Wed holiday)",
                "4.5",
                str(mon_sat_days),
                mon_sat_days == 4.5,
            )
            requests.delete(f"{BASE}/api/attendance/leaves/{leave_ids[-1]}", headers=staff_h, timeout=30)
            leave_ids.pop()

        # half_day on Saturday rejected
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": sat.isoformat(),
                "end_date": sat.isoformat(),
                "half_day": True,
                "reason": "__test_half_sat__",
            },
            timeout=30,
        )
        record("half-day on Saturday refused", "400", str(r.status_code), r.status_code == 400)

        # 2nd Saturday off → that Saturday counts 0
        second_sat = date(week_start.year, week_start.month, 8)
        while second_sat.weekday() != 5:
            second_sat += timedelta(days=1)
            if second_sat.month != week_start.month:
                break
        r = requests.put(
            f"{BASE}/api/attendance/policy",
            headers=admin_h,
            json={"day_hours": half_sat_hours, "saturday_off_weeks": [2]},
            timeout=30,
        )
        record("admin set saturday_off_weeks=[2]", "200", str(r.status_code), r.status_code == 200)
        fri_before = second_sat - timedelta(days=1)
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": fri_before.isoformat(),
                "end_date": second_sat.isoformat(),
                "reason": "__test_off_sat__",
            },
            timeout=30,
        )
        record("leave spanning 2nd-Sat-off", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            leave_ids.append(r.json()["id"])
            off_days = float(r.json().get("days") or -1)
            record("2nd Sat off → days == 1 (Fri only)", "1", str(off_days), off_days == 1.0)
            requests.delete(f"{BASE}/api/attendance/leaves/{leave_ids[-1]}", headers=staff_h, timeout=30)
            leave_ids.pop()

        # Restore Mon-Fri and re-apply leave for overlap / cancel flow
        r = requests.put(
            f"{BASE}/api/attendance/policy",
            headers=admin_h,
            json={"day_hours": mon_fri_hours, "saturday_off_weeks": []},
            timeout=30,
        )
        record("restore Mon-Fri for remaining tests", "200", str(r.status_code), r.status_code == 200)

        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": week_start.isoformat(),
                "end_date": week_end.isoformat(),
                "reason": "__test_leave_range__",
            },
            timeout=30,
        )
        record("re-apply Mon-Fri leave for overlap", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            leave_ids.append(r.json()["id"])

        # Overlap refused
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": mid_week.isoformat(),
                "end_date": mid_week.isoformat(),
                "reason": "__test_overlap__",
            },
            timeout=30,
        )
        record("overlap leave refused", "400", str(r.status_code), r.status_code == 400)

        # Cancel pending
        cancel_id = leave_ids[-1] if leave_ids else None
        if cancel_id:
            r = requests.delete(
                f"{BASE}/api/attendance/leaves/{cancel_id}",
                headers=staff_h,
                timeout=30,
            )
            record("cancel pending leave", "200", str(r.status_code), r.status_code == 200)
            if r.status_code == 200:
                leave_ids.remove(cancel_id)

        # Half-day = 0.5
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": half_day_date.isoformat(),
                "end_date": half_day_date.isoformat(),
                "half_day": True,
                "reason": "__test_half_day__",
            },
            timeout=30,
        )
        record("apply half-day leave", "200", str(r.status_code), r.status_code == 200)
        half_days = None
        if r.status_code == 200:
            leave_ids.append(r.json()["id"])
            half_days = r.json().get("days")
        record("half-day days == 0.5", "0.5", str(half_days), float(half_days or -1) == 0.5)

        # Admin deny a separate pending leave
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": deny_start.isoformat(),
                "end_date": deny_end.isoformat(),
                "reason": "__test_deny__",
            },
            timeout=30,
        )
        deny_id = None
        record("apply leave for deny", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            deny_id = r.json()["id"]
            leave_ids.append(deny_id)

        r = requests.post(
            f"{BASE}/api/attendance/approvals/leave/{deny_id}/deny",
            headers=admin_h,
            json={"comment": "test deny"},
            timeout=30,
        )
        record("admin deny leave", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            record(
                "denied status",
                "DENIED",
                str(r.json().get("status")),
                r.json().get("status") == "DENIED",
            )
            record(
                "deny decided_by set",
                "present",
                str(bool(r.json().get("decided_by"))),
                bool(r.json().get("decided_by")),
            )
            record(
                "deny decision_comment stored",
                "test deny",
                str(r.json().get("decision_comment")),
                r.json().get("decision_comment") == "test deny",
            )

        # Approve half-day → balance used += 0.5
        r = requests.get(f"{BASE}/api/attendance/leaves/my", headers=staff_h, timeout=30)
        record("GET leaves/my", "200", str(r.status_code), r.status_code == 200)
        half_id = None
        if r.status_code == 200:
            for row in r.json():
                if row.get("reason") == "__test_deny__":
                    record(
                        "leaves/my shows decision_comment",
                        "test deny",
                        str(row.get("decision_comment")),
                        row.get("decision_comment") == "test deny",
                    )
                if row.get("reason") == "__test_half_day__" and row.get("status") == "PENDING":
                    half_id = row["id"]

        used_before = float((balance_api_before or {}).get("used") or 0)
        unpaid_before = float((balance_api_before or {}).get("unpaid") or 0)
        r = requests.post(
            f"{BASE}/api/attendance/approvals/leave/{half_id}/approve",
            headers=admin_h,
            json={},
            timeout=30,
        )
        record("admin approve half-day", "200", str(r.status_code), r.status_code == 200)

        r = requests.get(
            f"{BASE}/api/attendance/balance",
            headers=staff_h,
            params={"year": week_start.year},
            timeout=30,
        )
        used_after = None
        if r.status_code == 200:
            used_after = float(r.json().get("used") or 0)
        record(
            "balance used +0.5 after approve",
            str(used_before + 0.5),
            str(used_after),
            used_after is not None and abs(used_after - (used_before + 0.5)) < 1e-6,
        )

        # Unpaid excess: force entitled=1 via SQL, approve 2-day leave
        async def _prep_excess_balance(entitled: float) -> None:
            """Isolate unpaid math: drop prior approved test leaves; upsert quota row."""
            import uuid as _uuid

            eng = create_async_engine(db_url)
            async with eng.begin() as conn:
                await conn.execute(
                    text(
                        """
                        DELETE FROM leaverequest
                        WHERE staff_id = :sid
                          AND reason IN ('__test_half_day__', '__test_excess__')
                        """
                    ),
                    {"sid": punch_staff_id},
                )
                existing = (
                    await conn.execute(
                        text(
                            """
                            SELECT id FROM leavebalance
                            WHERE staff_id = :sid AND year = :y
                            """
                        ),
                        {"sid": punch_staff_id, "y": excess_start.year},
                    )
                ).scalar_one_or_none()
                if existing:
                    await conn.execute(
                        text(
                            """
                            UPDATE leavebalance
                            SET entitled = :e, used = :u, unpaid = :up, updated_at = NOW()
                            WHERE id = :id
                            """
                        ),
                        {"e": entitled, "u": 0.0, "up": 0.0, "id": existing},
                    )
                else:
                    await conn.execute(
                        text(
                            """
                            INSERT INTO leavebalance
                                (id, staff_id, year, entitled, used, unpaid, created_at, updated_at)
                            VALUES
                                (:id, :sid, :y, :e, :u, :up, NOW(), NOW())
                            """
                        ),
                        {
                            "id": str(_uuid.uuid4()),
                            "sid": punch_staff_id,
                            "y": excess_start.year,
                            "e": entitled,
                            "u": 0.0,
                            "up": 0.0,
                        },
                    )
            await eng.dispose()

        if db_url:
            existed_excess_year = excess_start.year in balance_db_before_by_year
            asyncio.run(_prep_excess_balance(1.0))
            if not existed_excess_year:
                balance_years_created.add(excess_start.year)
            leave_ids[:] = [lid for lid in leave_ids if lid != half_id]

        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=staff_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": excess_start.isoformat(),
                "end_date": excess_end.isoformat(),
                "reason": "__test_excess__",
            },
            timeout=30,
        )
        excess_id = None
        record("apply 2-day leave for unpaid", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            excess_id = r.json()["id"]
            leave_ids.append(excess_id)
            record(
                "excess leave days == 2",
                "2",
                str(r.json().get("days")),
                float(r.json().get("days") or -1) == 2.0,
            )

        r = requests.post(
            f"{BASE}/api/attendance/approvals/leave/{excess_id}/approve",
            headers=admin_h,
            json={},
            timeout=30,
        )
        record("admin approve excess leave", "200", str(r.status_code), r.status_code == 200)

        r = requests.get(
            f"{BASE}/api/attendance/balance",
            headers=staff_h,
            params={"year": excess_start.year},
            timeout=30,
        )
        if r.status_code == 200:
            bal = r.json()
            record("excess used capped at 1", "1", str(bal.get("used")), float(bal.get("used") or -1) == 1.0)
            record("excess unpaid == 1", "1", str(bal.get("unpaid")), float(bal.get("unpaid") or -1) == 1.0)
        else:
            record("excess balance read", "200", str(r.status_code), False)

        # Staff 403 on approval endpoints
        r = requests.get(
            f"{BASE}/api/attendance/approvals",
            headers=staff_h,
            params={"type": "leave", "status": "PENDING"},
            timeout=30,
        )
        record("staff GET approvals 403", "403", str(r.status_code), r.status_code == 403)

        r = requests.post(
            f"{BASE}/api/attendance/approvals/leave/00000000-0000-0000-0000-000000000000/approve",
            headers=staff_h,
            json={},
            timeout=30,
        )
        record("staff POST approve 403", "403", str(r.status_code), r.status_code == 403)

        # Approvals status filter: ALL / PENDING / APPROVED / DENIED (case-insensitive)
        for typ in ("leave", "wfh", "checkout"):
            for st in ("ALL", "all", "PENDING", "APPROVED", "DENIED"):
                r = requests.get(
                    f"{BASE}/api/attendance/approvals",
                    headers=admin_h,
                    params={"type": typ, "status": st},
                    timeout=30,
                )
                ok = r.status_code == 200 and isinstance(r.json(), list)
                record(
                    f"admin GET approvals type={typ} status={st}",
                    "200 list",
                    f"{r.status_code} {type(r.json()).__name__ if r.status_code == 200 else r.text[:80]}",
                    ok,
                )
            r_bad = requests.get(
                f"{BASE}/api/attendance/approvals",
                headers=admin_h,
                params={"type": typ, "status": "NOPE"},
                timeout=30,
            )
            record(
                f"admin GET approvals type={typ} status=NOPE",
                "400",
                str(r_bad.status_code),
                r_bad.status_code == 400,
            )

        # WFH + outside geofence check-in (skip punches if staff already has today)
        from core.timeutil import today_ist

        ist_today = today_ist()

        r_today = requests.get(f"{BASE}/api/attendance/today", headers=staff_h, timeout=30)
        today_body = r_today.json() if r_today.status_code == 200 else None
        already_checked_in = bool(
            isinstance(today_body, dict) and (today_body.get("check_in_at") or today_body.get("id"))
        )
        if already_checked_in:
            record(
                "staff already has attendance today",
                SKIP_MSG,
                str(today_body.get("id")),
                True,
            )

        r = requests.post(
            f"{BASE}/api/attendance/locations",
            headers=admin_h,
            json={
                "name": OFFICE_NAME,
                "address": "leave/wfh test",
                "latitude": OFFICE_LAT,
                "longitude": OFFICE_LNG,
                "geofence_m": GEOFENCE_M,
            },
            timeout=30,
        )
        record("admin create test office", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            location_id = r.json()["id"]

        if already_checked_in:
            skip_check("staff request WFH today")
            skip_check("WFH pending (direct_wfh=false)")
            skip_check("outside check-in blocked before WFH approve")
            skip_check("admin approve WFH")
            skip_check("WFH decision_comment stored")
            skip_check("outside check-in OK with approved WFH")
            skip_check("enable checkout_approval")
            skip_check("check-out with approval required")
            skip_check("checkout status PENDING")
            skip_check("list checkout approvals")
            skip_check("checkout pending listed")
            skip_check("admin approve checkout")
            skip_check("checkout APPROVED")
        else:
            r = requests.post(
                f"{BASE}/api/attendance/wfh",
                headers=staff_h,
                json={"dates": [ist_today.isoformat()], "reason": "__test_wfh__"},
                timeout=30,
            )
            record("staff request WFH today", "200", str(r.status_code), r.status_code == 200)
            wfh_id = None
            if r.status_code == 200 and r.json():
                wfh_id = r.json()[0]["id"]
                wfh_ids.append(wfh_id)
                record(
                    "WFH pending (direct_wfh=false)",
                    "PENDING",
                    str(r.json()[0].get("status")),
                    r.json()[0].get("status") == "PENDING",
                )

            # Outside check-in must fail while WFH still pending
            r = requests.post(
                f"{BASE}/api/attendance/check-in",
                headers=staff_h,
                json={
                    "office_location_id": location_id,
                    "latitude": OUTSIDE_LAT,
                    "longitude": OUTSIDE_LNG,
                    "selfie_url": "/uploads/selfies/test-wfh.png",
                },
                timeout=30,
            )
            record(
                "outside check-in blocked before WFH approve",
                "403",
                str(r.status_code),
                r.status_code == 403,
            )

            r = requests.post(
                f"{BASE}/api/attendance/approvals/wfh/{wfh_id}/approve",
                headers=admin_h,
                json={"comment": "wfh ok"},
                timeout=30,
            )
            record("admin approve WFH", "200", str(r.status_code), r.status_code == 200)
            if r.status_code == 200:
                record(
                    "WFH decision_comment stored",
                    "wfh ok",
                    str(r.json().get("decision_comment")),
                    r.json().get("decision_comment") == "wfh ok",
                )

            r = requests.post(
                f"{BASE}/api/attendance/check-in",
                headers=staff_h,
                json={
                    "office_location_id": location_id,
                    "latitude": OUTSIDE_LAT,
                    "longitude": OUTSIDE_LNG,
                    "selfie_url": "/uploads/selfies/test-wfh.png",
                },
                timeout=30,
            )
            record(
                "outside check-in OK with approved WFH",
                "200",
                str(r.status_code),
                r.status_code == 200,
            )
            if r.status_code == 200:
                day_id = r.json().get("id")
                created_day_id = day_id

            # Checkout approvals (temporary policy.checkout_approval=true)
            r = requests.put(
                f"{BASE}/api/attendance/policy",
                headers=admin_h,
                json={"checkout_approval": True},
                timeout=30,
            )
            record("enable checkout_approval", "200", str(r.status_code), r.status_code == 200)

            r = requests.post(
                f"{BASE}/api/attendance/check-out",
                headers=staff_h,
                json={
                    "latitude": OUTSIDE_LAT,
                    "longitude": OUTSIDE_LNG,
                    "selfie_url": "/uploads/selfies/test-wfh-out.png",
                },
                timeout=30,
            )
            record(
                "check-out with approval required",
                "200",
                str(r.status_code),
                r.status_code == 200,
            )
            if r.status_code == 200:
                day_id = r.json().get("id") or day_id
                created_day_id = day_id or created_day_id
                # Final checkout approval is deferred until day finalize (past dates).
                record(
                    "checkout not PENDING mid-day",
                    "null/None",
                    str(r.json().get("checkout_approval_status")),
                    r.json().get("checkout_approval_status") in (None, "null"),
                )
                record(
                    "check-out punctuality IN_PROGRESS",
                    "IN_PROGRESS",
                    str(r.json().get("punctuality")),
                    r.json().get("punctuality") == "IN_PROGRESS",
                )

            r = requests.get(
                f"{BASE}/api/attendance/approvals",
                headers=admin_h,
                params={"type": "checkout", "status": "PENDING"},
                timeout=30,
            )
            record("list checkout approvals", "200", str(r.status_code), r.status_code == 200)
            listed = False
            if r.status_code == 200:
                listed = any(x.get("id") == day_id for x in r.json())
            # Mid-day check-out should not appear as pending approval.
            record(
                "checkout pending listed",
                "missing",
                "present" if listed else "missing",
                not listed,
            )
            # Approval of final checkout happens after day finalize — skip mid-day approve.

        r = requests.get(f"{BASE}/api/attendance/today-summary", headers=admin_h, timeout=30)
        record("admin today-summary", "200", str(r.status_code), r.status_code == 200)

    finally:
        # Cleanup every row this test created / touched, then restore policy + balance.
        try:
            import asyncio
            from pathlib import Path

            from dotenv import load_dotenv
            from sqlalchemy import text
            from sqlalchemy.ext.asyncio import create_async_engine

            repo = Path(__file__).resolve().parents[1]
            backend_dir = repo / "backend"
            if str(backend_dir) not in sys.path:
                sys.path.insert(0, str(backend_dir))
            load_dotenv(backend_dir / ".env")

            db_url = os.environ.get("DATABASE_URL")

            async def _cleanup() -> None:
                eng = create_async_engine(db_url)
                async with eng.begin() as conn:
                    for lid in leave_ids:
                        await conn.execute(
                            text("DELETE FROM leaverequest WHERE id = :id"),
                            {"id": lid},
                        )
                    await conn.execute(
                        text(
                            "DELETE FROM leaverequest "
                            "WHERE staff_id = :sid AND reason LIKE '__test_%'"
                        ),
                        {"sid": punch_staff_id},
                    )
                    for wid in wfh_ids:
                        await conn.execute(
                            text("DELETE FROM wfhrequest WHERE id = :id"),
                            {"id": wid},
                        )
                    await conn.execute(
                        text(
                            "DELETE FROM wfhrequest "
                            "WHERE staff_id = :sid AND reason = '__test_wfh__'"
                        ),
                        {"sid": punch_staff_id},
                    )
                    # Never delete real attendance — only the day this run created.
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
                        text("DELETE FROM officelocation WHERE name = :n"),
                        {"n": OFFICE_NAME},
                    )
                    if holiday_id:
                        await conn.execute(
                            text("DELETE FROM holiday WHERE id = :id"),
                            {"id": holiday_id},
                        )
                    await conn.execute(
                        text("DELETE FROM holiday WHERE name = :n"),
                        {"n": HOLIDAY_NAME},
                    )
                    # Restore or delete LeaveBalance for every year this test touched
                    years = set(balance_db_before_by_year) | set(balance_years_created) | {
                        week_start.year,
                        excess_start.year,
                    }
                    for y in sorted(years):
                        if y in balance_years_created and y not in balance_db_before_by_year:
                            await conn.execute(
                                text(
                                    """
                                    DELETE FROM leavebalance
                                    WHERE staff_id = :sid AND year = :y
                                    """
                                ),
                                {"sid": punch_staff_id, "y": y},
                            )
                            print(f"LeaveBalance year {y}: DELETED (test-created)")
                        elif y in balance_db_before_by_year:
                            snap = balance_db_before_by_year[y]
                            await conn.execute(
                                text(
                                    """
                                    UPDATE leavebalance
                                    SET entitled = :e, used = :u, unpaid = :up,
                                        updated_at = NOW()
                                    WHERE id = :id
                                    """
                                ),
                                {
                                    "e": float(snap.get("entitled") or 0),
                                    "u": float(snap.get("used") or 0),
                                    "up": float(snap.get("unpaid") or 0),
                                    "id": snap["id"],
                                },
                            )
                            print(f"LeaveBalance year {y}: RESTORED {snap}")
                    after_rows = []
                    for y in sorted(years):
                        r_after = await conn.execute(
                            text(
                                """
                                SELECT id, year, entitled, used, unpaid
                                FROM leavebalance
                                WHERE staff_id = :sid AND year = :y
                                """
                            ),
                            {"sid": punch_staff_id, "y": y},
                        )
                        row = r_after.mappings().first()
                        if row:
                            after_rows.append(dict(row))
                    print("LeaveBalance AFTER cleanup:", after_rows or "(no rows)")
                await eng.dispose()

            if db_url:
                asyncio.run(_cleanup())
                record("cleanup test rows", "done", "done", True)
            else:
                record("cleanup test rows", "done", "no DATABASE_URL", False)
        except Exception as e:
            record("cleanup test rows", "ok", f"error:{type(e).__name__}:{e}", False)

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
                    "day_hours",
                    "saturday_off_weeks",
                    "grace_min",
                    "annual_leave_quota",
                    "leave_credit",
                    "optional_holidays",
                    "auto_leave",
                    "direct_wfh",
                )
                if k in policy_before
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
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
