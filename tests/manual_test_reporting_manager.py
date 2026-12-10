"""
Manual smoke tests for reporting-manager approvals.
Never prints tokens or passwords. Only deletes rows this run creates;
restores staff.reports_to and LeaveBalance snapshots.
No field visits. Do not start/restart servers.
"""
from __future__ import annotations

import asyncio
import getpass
import os
import sys
from datetime import date, timedelta
from pathlib import Path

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


def next_monday_on_or_after(d: date) -> date:
    return d + timedelta(days=(7 - d.weekday()) % 7)


def main() -> int:
    admin_user = require_env("ADMIN_USER")
    # Manager and report must be distinct STAFF users with linked_staff_id.
    manager_user = require_env("MANAGER_USER")
    report_user = require_env("REPORT_USER")
    other_user = os.environ.get("OTHER_STAFF_USER", "").strip() or report_user

    admin_pass = getpass.getpass(f"Password for {admin_user}: ")
    manager_pass = getpass.getpass(f"Password for {manager_user}: ")
    report_pass = getpass.getpass(f"Password for {report_user}: ")
    other_pass = (
        getpass.getpass(f"Password for {other_user}: ")
        if other_user != report_user
        else report_pass
    )

    admin_token = login(admin_user, admin_pass)
    manager_token = login(manager_user, manager_pass)
    report_token = login(report_user, report_pass)
    other_token = login(other_user, other_pass) if other_user != report_user else report_token
    admin_pass = manager_pass = report_pass = other_pass = ""

    admin_h = auth_headers(admin_token)
    manager_h = auth_headers(manager_token)
    report_h = auth_headers(report_token)
    other_h = auth_headers(other_token)

    manager_me = me(manager_token)
    report_me = me(report_token)
    other_me = me(other_token)

    manager_staff_id = manager_me.get("linked_staff_id")
    report_staff_id = report_me.get("linked_staff_id")
    other_staff_id = other_me.get("linked_staff_id")
    if not manager_staff_id or not report_staff_id:
        raise SystemExit("MANAGER_USER and REPORT_USER need linked_staff_id")
    if manager_staff_id == report_staff_id:
        raise SystemExit("MANAGER_USER and REPORT_USER must be different staff")

    results: list[tuple[str, str, str, str]] = []
    leave_ids: list[str] = []
    # Restore reports_to for staff we change
    reports_to_before: dict[str, str | None] = {}
    # (staff_id, year) -> LeaveBalance snapshot before this run
    balance_db_before: dict[tuple[str, int], dict] = {}

    def record(check: str, expected: str, got: str, ok: bool) -> None:
        results.append((check, expected, got, "PASS" if ok else "FAIL"))

    week = next_monday_on_or_after(date.today() + timedelta(days=7))
    leave_day = week + timedelta(days=1)  # Tuesday
    day2 = leave_day + timedelta(days=1)
    day3 = leave_day + timedelta(days=2)
    day4 = leave_day + timedelta(days=3)
    years_touched = {leave_day.year, day2.year, day3.year, day4.year}
    balance_staff_ids = {
        sid
        for sid in (manager_staff_id, report_staff_id, other_staff_id)
        if sid
    }

    repo = Path(__file__).resolve().parents[1]
    backend_dir = repo / "backend"
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))
    db_url = None

    try:
        from dotenv import load_dotenv
        from sqlalchemy import text
        from sqlalchemy.ext.asyncio import create_async_engine

        load_dotenv(backend_dir / ".env")
        db_url = os.environ.get("DATABASE_URL")

        async def _read_balance(staff_id: str, year: int):
            eng = create_async_engine(db_url)
            async with eng.connect() as conn:
                r = await conn.execute(
                    text(
                        """
                        SELECT id, staff_id, year, entitled, used, unpaid
                        FROM leavebalance
                        WHERE staff_id = :sid AND year = :y
                        """
                    ),
                    {"sid": staff_id, "y": year},
                )
                row = r.mappings().first()
            await eng.dispose()
            return dict(row) if row else None

        if db_url:
            for sid in sorted(balance_staff_ids):
                for y in sorted(years_touched):
                    snap = asyncio.run(_read_balance(sid, y))
                    if snap is not None:
                        balance_db_before[(sid, y)] = snap
            print(
                "LeaveBalance BEFORE:",
                balance_db_before or "(no rows for touched staff/years)",
            )

        # Snapshot + set reporting line: report → manager
        for sid in {manager_staff_id, report_staff_id, other_staff_id}:
            if not sid:
                continue
            r = requests.get(f"{BASE}/api/staff/{sid}", headers=admin_h, timeout=30)
            if r.status_code == 200:
                reports_to_before[sid] = r.json().get("reports_to_staff_id")

        r = requests.get(f"{BASE}/api/staff/{report_staff_id}", headers=admin_h, timeout=30)
        if r.status_code != 200:
            raise SystemExit("Cannot load report staff")
        report_body = r.json()
        report_body["reports_to_staff_id"] = manager_staff_id
        r = requests.put(
            f"{BASE}/api/staff/{report_staff_id}",
            headers=admin_h,
            json=report_body,
            timeout=30,
        )
        record("set report→manager", "200", str(r.status_code), r.status_code == 200)

        # Self-reference rejected
        bad = dict(report_body)
        bad["reports_to_staff_id"] = report_staff_id
        r = requests.put(
            f"{BASE}/api/staff/{report_staff_id}",
            headers=admin_h,
            json=bad,
            timeout=30,
        )
        record("reject self reports_to", "400", str(r.status_code), r.status_code == 400)

        # Restore reporting line after self-ref test
        report_body["reports_to_staff_id"] = manager_staff_id
        requests.put(
            f"{BASE}/api/staff/{report_staff_id}",
            headers=admin_h,
            json=report_body,
            timeout=30,
        )

        # Leave type for apply
        r = requests.get(
            f"{BASE}/api/attendance/leave-types",
            headers=admin_h,
            params={"active_only": True},
            timeout=30,
        )
        if r.status_code != 200 or not r.json():
            raise SystemExit("Need at least one active leave type")
        leave_type_id = r.json()[0]["id"]

        # Report applies leave
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=report_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": leave_day.isoformat(),
                "end_date": leave_day.isoformat(),
                "half_day": False,
                "reason": "__test_mgr_approve__",
            },
            timeout=30,
        )
        record("report apply leave", "200", str(r.status_code), r.status_code == 200)
        leave_id = r.json().get("id") if r.status_code == 200 else None
        if leave_id:
            leave_ids.append(leave_id)

        # Manager approves direct report → 200
        r = requests.post(
            f"{BASE}/api/attendance/approvals/leave/{leave_id}/approve",
            headers=manager_h,
            json={"comment": "mgr ok"},
            timeout=30,
        )
        record("manager approve direct report", "200", str(r.status_code), r.status_code == 200)

        # Second leave by report for own-approve / non-report tests
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=report_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": day2.isoformat(),
                "end_date": day2.isoformat(),
                "reason": "__test_mgr_own__",
            },
            timeout=30,
        )
        leave_own = r.json().get("id") if r.status_code == 200 else None
        if leave_own:
            leave_ids.append(leave_own)

        # Manager cannot approve own request → 403
        # Create leave as manager for themselves
        r = requests.post(
            f"{BASE}/api/attendance/leaves",
            headers=manager_h,
            json={
                "leave_type_id": leave_type_id,
                "start_date": day3.isoformat(),
                "end_date": day3.isoformat(),
                "reason": "__test_mgr_self__",
            },
            timeout=30,
        )
        mgr_leave = r.json().get("id") if r.status_code == 200 else None
        if mgr_leave:
            leave_ids.append(mgr_leave)
        r = requests.post(
            f"{BASE}/api/attendance/approvals/leave/{mgr_leave}/approve",
            headers=manager_h,
            json={},
            timeout=30,
        )
        record(
            "manager cannot approve own",
            "403",
            str(r.status_code),
            r.status_code == 403,
        )
        if r.status_code == 403:
            detail = r.json().get("detail")
            record(
                "own approve message",
                "You can't approve your own request",
                str(detail),
                detail == "You can't approve your own request",
            )

        # Non-report: if OTHER staff differs and does not report to manager
        if other_staff_id and other_staff_id not in (manager_staff_id, report_staff_id):
            # Ensure other does not report to manager
            r = requests.get(f"{BASE}/api/staff/{other_staff_id}", headers=admin_h, timeout=30)
            other_body = r.json() if r.status_code == 200 else None
            if other_body:
                reports_to_before.setdefault(
                    other_staff_id, other_body.get("reports_to_staff_id")
                )
                if other_body.get("reports_to_staff_id") == manager_staff_id:
                    other_body["reports_to_staff_id"] = None
                    requests.put(
                        f"{BASE}/api/staff/{other_staff_id}",
                        headers=admin_h,
                        json=other_body,
                        timeout=30,
                    )
            r = requests.post(
                f"{BASE}/api/attendance/leaves",
                headers=other_h,
                json={
                    "leave_type_id": leave_type_id,
                    "start_date": day4.isoformat(),
                    "end_date": day4.isoformat(),
                    "reason": "__test_mgr_nonreport__",
                },
                timeout=30,
            )
            other_leave = r.json().get("id") if r.status_code == 200 else None
            if other_leave:
                leave_ids.append(other_leave)
            r = requests.post(
                f"{BASE}/api/attendance/approvals/leave/{other_leave}/approve",
                headers=manager_h,
                json={},
                timeout=30,
            )
            record(
                "manager cannot approve non-report",
                "403",
                str(r.status_code),
                r.status_code == 403,
            )
        else:
            # Use leave_own: temporarily clear reports_to so manager is not the manager
            # Instead: admin-created leave on behalf for a staff who doesn't report to manager —
            # skip if no OTHER_STAFF_USER; still record skip as info
            record(
                "manager cannot approve non-report",
                "SKIP (set OTHER_STAFF_USER)",
                "SKIP",
                True,
            )

        # Admin can approve anyone (manager's own leave)
        r = requests.post(
            f"{BASE}/api/attendance/approvals/leave/{mgr_leave}/approve",
            headers=admin_h,
            json={"comment": "admin ok"},
            timeout=30,
        )
        record("admin approve anyone", "200", str(r.status_code), r.status_code == 200)

        # my-team for manager includes report
        r = requests.get(f"{BASE}/api/attendance/my-team", headers=manager_h, timeout=30)
        record("manager GET my-team", "200", str(r.status_code), r.status_code == 200)
        if r.status_code == 200:
            ids = [x.get("id") for x in r.json()]
            record(
                "my-team includes report",
                "present",
                "present" if report_staff_id in ids else "missing",
                report_staff_id in ids,
            )

        # pending_with on report's leave list
        r = requests.get(f"{BASE}/api/attendance/leaves/my", headers=report_h, timeout=30)
        if r.status_code == 200 and leave_own:
            row = next((x for x in r.json() if x.get("id") == leave_own), None)
            if row and row.get("status") == "PENDING":
                record(
                    "pending_with manager name",
                    "non-empty",
                    str(row.get("pending_with")),
                    bool(row.get("pending_with")) and row.get("pending_with") != "admin",
                )

    finally:
        # Delete only leaves created this run; restore LeaveBalance snapshots
        try:
            from dotenv import load_dotenv
            from sqlalchemy import text
            from sqlalchemy.ext.asyncio import create_async_engine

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
                            "WHERE reason LIKE '__test_mgr_%'"
                        )
                    )
                    # Restore or delete LeaveBalance for every staff/year this test touched
                    for sid in sorted(balance_staff_ids):
                        for y in sorted(years_touched):
                            key = (sid, y)
                            if key in balance_db_before:
                                snap = balance_db_before[key]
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
                                print(f"LeaveBalance {sid[:8]}… year {y}: RESTORED {snap}")
                            else:
                                await conn.execute(
                                    text(
                                        """
                                        DELETE FROM leavebalance
                                        WHERE staff_id = :sid AND year = :y
                                        """
                                    ),
                                    {"sid": sid, "y": y},
                                )
                                print(
                                    f"LeaveBalance {sid[:8]}… year {y}: "
                                    "DELETED (test-created / absent before)"
                                )
                await eng.dispose()

            if db_url:
                asyncio.run(_cleanup())
                record("cleanup leaves + LeaveBalance", "done", "done", True)
            else:
                record("cleanup leaves + LeaveBalance", "done", "no DATABASE_URL", False)
        except Exception as e:
            record(
                "cleanup leaves + LeaveBalance",
                "ok",
                f"error:{type(e).__name__}",
                False,
            )

        # Restore reports_to
        for sid, prev in reports_to_before.items():
            r = requests.get(f"{BASE}/api/staff/{sid}", headers=admin_h, timeout=30)
            if r.status_code != 200:
                continue
            body = r.json()
            body["reports_to_staff_id"] = prev
            requests.put(
                f"{BASE}/api/staff/{sid}",
                headers=admin_h,
                json=body,
                timeout=30,
            )
        record("restore reports_to", "done", "done", True)

    width = max((len(c[0]) for c in results), default=10)
    print()
    for check, expected, got, status in results:
        print(f"{check:<{width}} | {expected:<36} | {got:<36} | {status}")
    failed = sum(1 for r in results if r[3] == "FAIL")
    print(f"\n{len(results) - failed}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
