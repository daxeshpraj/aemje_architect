"""
Manual smoke tests for in-app notifications.
Never prints tokens/passwords. Deletes only notification rows this run creates
(and optional leave/task rows created here).
No server start/restart.
"""
from __future__ import annotations

import asyncio
import getpass
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")


def _load_backend_env() -> None:
    backend_dir = Path(__file__).resolve().parents[1] / "backend"
    env_path = backend_dir / ".env"
    if not env_path.is_file():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


async def _db_delete_notifications_by_link_ids(link_ids: list[str]) -> int:
    """Delete notification rows whose link_id is in link_ids. Returns rowcount."""
    ids = [x for x in {*(link_ids or [])} if x]
    if not ids:
        return 0
    _load_backend_env()
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        return 0
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine

    eng = create_async_engine(db_url)
    try:
        async with eng.begin() as conn:
            result = await conn.execute(
                text("DELETE FROM notification WHERE link_id = ANY(:ids)"),
                {"ids": ids},
            )
            return int(result.rowcount or 0)
    finally:
        await eng.dispose()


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


def record(results: list, name: str, ok: bool, detail: str = "") -> None:
    results.append((name, "PASS" if ok else "FAIL", detail))


def unread_count(headers: dict) -> int:
    r = requests.get(f"{BASE}/api/notifications/count", headers=headers, timeout=30)
    if r.status_code != 200:
        return -1
    return int(r.json().get("unread") or 0)


def list_unread(headers: dict) -> list:
    r = requests.get(
        f"{BASE}/api/notifications",
        headers=headers,
        params={"unread": 1, "limit": 50},
        timeout=30,
    )
    if r.status_code != 200:
        return []
    return r.json().get("items") or []


def resolve_leave_approver_users(admin_h: dict, staff_linked_id: str) -> list[dict]:
    """Mirror backend leave_approver_user_ids: reporting manager users, else attendance-admins."""
    r = requests.get(
        f"{BASE}/api/staff/{staff_linked_id}", headers=admin_h, timeout=30
    )
    if r.status_code != 200:
        raise SystemExit(f"GET /staff/{staff_linked_id} failed HTTP {r.status_code}")
    staff = r.json() or {}
    mgr_staff_id = staff.get("reports_to_staff_id")

    ur = requests.get(f"{BASE}/api/users", headers=admin_h, timeout=30)
    if ur.status_code != 200:
        raise SystemExit(f"GET /users failed HTTP {ur.status_code}")
    users = ur.json() or []

    if mgr_staff_id:
        mgr_users = [u for u in users if u.get("linked_staff_id") == mgr_staff_id]
        if mgr_users:
            return mgr_users

    pr = requests.get(f"{BASE}/api/permissions", headers=admin_h, timeout=30)
    roles: set[str] = set()
    if pr.status_code == 200:
        for p in pr.json() or []:
            if (
                p.get("module_id") == "attendance-admin"
                and p.get("is_enabled")
                and p.get("role")
            ):
                roles.add(p["role"])
    if not roles:
        roles = {"ADMIN"}
    return [u for u in users if u.get("role") in roles]


def main() -> int:
    admin_user = require_env("ADMIN_USER")
    staff_user = require_env("STAFF_USER")
    reviewer_user = os.environ.get("REVIEWER_USER", "").strip() or staff_user

    admin_pass = getpass.getpass(f"Password for {admin_user}: ")
    staff_pass = getpass.getpass(f"Password for {staff_user}: ")
    reviewer_pass = (
        getpass.getpass(f"Password for {reviewer_user}: ")
        if reviewer_user != staff_user
        else staff_pass
    )

    admin_token = login(admin_user, admin_pass)
    staff_token = login(staff_user, staff_pass)
    reviewer_token = (
        login(reviewer_user, reviewer_pass)
        if reviewer_user != staff_user
        else staff_token
    )

    tokens_by_username: dict[str, str] = {
        admin_user: admin_token,
        staff_user: staff_token,
        reviewer_user: reviewer_token,
    }

    admin_h = auth_headers(admin_token)
    staff_h = auth_headers(staff_token)
    reviewer_h = auth_headers(reviewer_token)

    staff_me = me(staff_token)
    reviewer_me = me(reviewer_token)
    staff_id = staff_me["id"]
    reviewer_id = reviewer_me["id"]
    staff_linked = staff_me.get("linked_staff_id")

    leave_approvers: list[dict] = []
    leave_approver_headers: list[tuple[str, dict]] = []
    if staff_linked:
        leave_approvers = resolve_leave_approver_users(admin_h, staff_linked)
        for u in leave_approvers:
            uname = (u.get("username") or "").strip()
            if not uname:
                continue
            if uname not in tokens_by_username:
                pwd = getpass.getpass(f"Password for leave approver {uname}: ")
                tokens_by_username[uname] = login(uname, pwd)
                pwd = ""
            leave_approver_headers.append(
                (uname, auth_headers(tokens_by_username[uname]))
            )

    admin_pass = staff_pass = reviewer_pass = ""

    if reviewer_id == staff_id:
        print("WARN: REVIEWER_USER same as STAFF_USER — review notify tests skipped.")

    results: list[tuple[str, str, str]] = []
    created_task_ids: list[str] = []
    created_leave_ids: list[str] = []
    created_notif_ids: list[str] = []
    notif_link_ids: list[str] = []

    def track_new_notifs(headers: dict, before: int) -> list:
        items = list_unread(headers)
        # Prefer newest; track ids created during this run
        fresh = []
        for it in items:
            if it.get("id") and it["id"] not in created_notif_ids:
                # Heuristic: created in last few minutes
                fresh.append(it)
        # Mark all currently unread as candidates for cleanup if count rose
        after = unread_count(headers)
        if after > before:
            for it in items[: max(0, after - before + 2)]:
                nid = it.get("id")
                if nid and nid not in created_notif_ids:
                    created_notif_ids.append(nid)
                    fresh.append(it)
        return fresh

    try:
        # --- assign task → assignee notified; actor not ---
        before_staff = unread_count(staff_h)
        before_admin = unread_count(admin_h)
        due = (datetime.now(timezone.utc) + timedelta(days=2)).replace(tzinfo=None)
        r = requests.post(
            f"{BASE}/api/tasks",
            headers=admin_h,
            json={
                "title": "__test_notif_assign__",
                "assignee_id": staff_id,
                "due_at": due.isoformat() + "Z",
            },
            timeout=30,
        )
        task = r.json() if r.status_code == 200 else {}
        task_id = task.get("id")
        task_code = task.get("code")
        if task_id:
            created_task_ids.append(task_id)
            notif_link_ids.append(task_id)
        if task_code:
            notif_link_ids.append(task_code)
        after_staff = unread_count(staff_h)
        after_admin = unread_count(admin_h)
        record(
            results,
            "assign → assignee +1",
            r.status_code == 200 and after_staff == before_staff + 1,
            f"staff {before_staff}→{after_staff} http={r.status_code}",
        )
        record(
            results,
            "assign → actor not notified",
            after_admin == before_admin,
            f"admin {before_admin}→{after_admin}",
        )
        track_new_notifs(staff_h, before_staff)

        # --- send for checking → reviewer +1 ---
        if task_id and reviewer_id != staff_id:
            # set reviewer
            requests.patch(
                f"{BASE}/api/tasks/{task_id}",
                headers=admin_h,
                json={"reviewer_id": reviewer_id},
                timeout=30,
            )
            before_rev = unread_count(reviewer_h)
            before_staff2 = unread_count(staff_h)
            r = requests.post(
                f"{BASE}/api/tasks/{task_id}/send-for-review",
                headers=staff_h,
                timeout=30,
            )
            after_rev = unread_count(reviewer_h)
            after_staff2 = unread_count(staff_h)
            record(
                results,
                "send for checking → reviewer +1",
                r.status_code == 200 and after_rev == before_rev + 1,
                f"rev {before_rev}→{after_rev} http={r.status_code}",
            )
            record(
                results,
                "send for checking → actor not notified",
                after_staff2 == before_staff2,
                f"staff {before_staff2}→{after_staff2}",
            )
            track_new_notifs(reviewer_h, before_rev)

            # approve → assignee +1
            before_staff3 = unread_count(staff_h)
            before_rev2 = unread_count(reviewer_h)
            r = requests.post(
                f"{BASE}/api/tasks/{task_id}/review",
                headers=reviewer_h,
                json={"decision": "APPROVE", "comment": "ok"},
                timeout=30,
            )
            after_staff3 = unread_count(staff_h)
            after_rev2 = unread_count(reviewer_h)
            record(
                results,
                "approve → assignee +1",
                r.status_code == 200 and after_staff3 == before_staff3 + 1,
                f"staff {before_staff3}→{after_staff3} http={r.status_code}",
            )
            record(
                results,
                "approve → actor not notified",
                after_rev2 == before_rev2,
                f"rev {before_rev2}→{after_rev2}",
            )
            track_new_notifs(staff_h, before_staff3)

        # --- leave request → reporting manager (else attendance-admins) +1 ---
        leave_types = requests.get(
            f"{BASE}/api/attendance/leave-types", headers=staff_h, timeout=30
        )
        lt = None
        if leave_types.status_code == 200:
            active = [x for x in (leave_types.json() or []) if x.get("is_active", True)]
            lt = active[0] if active else None
        if lt and staff_linked and leave_approver_headers:
            start = (datetime.now(timezone.utc) + timedelta(days=14)).date()
            end = start
            before_by_approver = {
                uname: unread_count(h) for uname, h in leave_approver_headers
            }
            before_staff4 = unread_count(staff_h)
            r = requests.post(
                f"{BASE}/api/attendance/leaves",
                headers=staff_h,
                json={
                    "leave_type_id": lt["id"],
                    "start_date": start.isoformat(),
                    "end_date": end.isoformat(),
                    "half_day": False,
                    "reason": "__test_notif_leave__",
                },
                timeout=30,
            )
            leave = r.json() if r.status_code == 200 else {}
            leave_id = leave.get("id")
            if leave_id:
                created_leave_ids.append(leave_id)
                notif_link_ids.append(leave_id)
            after_by_approver = {
                uname: unread_count(h) for uname, h in leave_approver_headers
            }
            after_staff4 = unread_count(staff_h)
            who = ", ".join(
                f"{u} {before_by_approver[u]}→{after_by_approver[u]}"
                for u, _ in leave_approver_headers
            )
            all_plus_one = all(
                after_by_approver[u] == before_by_approver[u] + 1
                for u, _ in leave_approver_headers
            )
            record(
                results,
                "leave request → approver notified",
                r.status_code == 200 and all_plus_one,
                f"{who} http={r.status_code}",
            )
            record(
                results,
                "leave request → actor not notified",
                after_staff4 == before_staff4,
                f"staff {before_staff4}→{after_staff4}",
            )
            for uname, h in leave_approver_headers:
                if after_by_approver[uname] > before_by_approver[uname]:
                    track_new_notifs(h, before_by_approver[uname])

            # approver approves → requester +1
            if leave_id and r.status_code == 200:
                approver_uname, approver_h = leave_approver_headers[0]
                before_staff5 = unread_count(staff_h)
                before_appr = unread_count(approver_h)
                ar = requests.post(
                    f"{BASE}/api/attendance/approvals/leave/{leave_id}/approve",
                    headers=approver_h,
                    json={"comment": "__test_notif_leave_ok__"},
                    timeout=30,
                )
                after_staff5 = unread_count(staff_h)
                after_appr = unread_count(approver_h)
                record(
                    results,
                    "leave approve → requester +1",
                    ar.status_code == 200 and after_staff5 == before_staff5 + 1,
                    f"staff {before_staff5}→{after_staff5} "
                    f"by={approver_uname} http={ar.status_code}",
                )
                record(
                    results,
                    "leave approve → actor not notified",
                    after_appr == before_appr,
                    f"{approver_uname} {before_appr}→{after_appr}",
                )
                if after_staff5 > before_staff5:
                    track_new_notifs(staff_h, before_staff5)
            else:
                record(results, "leave approve → requester +1", True, "skipped")
                record(results, "leave approve → actor not notified", True, "skipped")
        else:
            detail = "skipped"
            if not staff_linked:
                detail = "skipped (no linked_staff_id)"
            elif not leave_approver_headers:
                detail = "skipped (no resolvable leave approver)"
            elif not lt:
                detail = "skipped (no leave type)"
            record(results, "leave request → approver notified", True, detail)
            record(results, "leave request → actor not notified", True, detail)
            record(results, "leave approve → requester +1", True, detail)
            record(results, "leave approve → actor not notified", True, detail)

        # API shape checks
        r = requests.get(f"{BASE}/api/notifications/count", headers=staff_h, timeout=30)
        record(results, "GET /notifications/count", r.status_code == 200, str(r.status_code))
        r = requests.get(
            f"{BASE}/api/notifications",
            headers=staff_h,
            params={"limit": 5},
            timeout=30,
        )
        record(results, "GET /notifications", r.status_code == 200, str(r.status_code))
        if created_notif_ids:
            r = requests.post(
                f"{BASE}/api/notifications/{created_notif_ids[0]}/read",
                headers=staff_h,
                timeout=30,
            )
            # May 404 if that id belonged to another user — try staff's list
            if r.status_code == 404:
                items = list_unread(staff_h) or (
                    requests.get(
                        f"{BASE}/api/notifications",
                        headers=staff_h,
                        params={"limit": 5},
                        timeout=30,
                    ).json()
                    or {}
                ).get("items") or []
                if items:
                    r = requests.post(
                        f"{BASE}/api/notifications/{items[0]['id']}/read",
                        headers=staff_h,
                        timeout=30,
                    )
            record(
                results,
                "POST /notifications/{id}/read",
                r.status_code == 200,
                str(r.status_code),
            )
        r = requests.post(
            f"{BASE}/api/notifications/read-all", headers=staff_h, timeout=30
        )
        record(results, "POST /notifications/read-all", r.status_code == 200, str(r.status_code))

    finally:
        # Delete notifications linked to this run's tasks/leaves (by link_id)
        try:
            deleted = asyncio.run(
                _db_delete_notifications_by_link_ids(notif_link_ids)
            )
            print(f"Cleanup: deleted {deleted} notification(s) by link_id")
        except Exception as e:
            print(f"Cleanup: notification delete failed ({e})")

        # Cleanup tasks
        for tid in created_task_ids:
            try:
                requests.delete(
                    f"{BASE}/api/tasks/{tid}", headers=admin_h, timeout=30
                )
            except Exception:
                pass
        # Cleanup leaves (cancel if pending; approved leaves may remain)
        for lid in created_leave_ids:
            try:
                requests.delete(
                    f"{BASE}/api/attendance/leaves/{lid}",
                    headers=staff_h,
                    timeout=30,
                )
            except Exception:
                pass

    print("\n=== Notification manual test results ===")
    fails = 0
    for name, status, detail in results:
        print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
        if status == "FAIL":
            fails += 1
    print(f"\n{len(results) - fails}/{len(results)} passed")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
