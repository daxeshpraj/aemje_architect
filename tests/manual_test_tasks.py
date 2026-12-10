"""
Manual smoke tests for Tasks APIs.
Never prints tokens or passwords. Deletes only rows this run creates
(tasks, checklist templates, extra statuses). Does not touch seed statuses.
No server start/restart.
"""
from __future__ import annotations

import getpass
import os
import sys
from datetime import datetime, timedelta, timezone

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")
TEMPLATE_NAME = "__test_tasks_checklist_tmpl__"
STATUS_NAME = "__test_tasks_status__"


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


def main() -> int:
    admin_user = require_env("ADMIN_USER")
    staff_user = require_env("STAFF_USER")
    reviewer_user = os.environ.get("REVIEWER_USER", "").strip() or staff_user
    manager_user = os.environ.get("MANAGER_USER", "").strip()
    report_user = os.environ.get("REPORT_USER", "").strip()

    admin_pass = getpass.getpass(f"Password for {admin_user}: ")
    staff_pass = getpass.getpass(f"Password for {staff_user}: ")
    reviewer_pass = (
        getpass.getpass(f"Password for {reviewer_user}: ")
        if reviewer_user != staff_user
        else staff_pass
    )
    manager_pass = (
        getpass.getpass(f"Password for {manager_user}: ") if manager_user else ""
    )
    report_pass = (
        getpass.getpass(f"Password for {report_user}: ") if report_user else ""
    )

    admin_token = login(admin_user, admin_pass)
    staff_token = login(staff_user, staff_pass)
    reviewer_token = (
        login(reviewer_user, reviewer_pass)
        if reviewer_user != staff_user
        else staff_token
    )
    manager_token = login(manager_user, manager_pass) if manager_user else None
    report_token = login(report_user, report_pass) if report_user else None
    admin_pass = staff_pass = reviewer_pass = manager_pass = report_pass = ""

    admin_h = auth_headers(admin_token)
    staff_h = auth_headers(staff_token)
    reviewer_h = auth_headers(reviewer_token)

    admin_me = me(admin_token)
    staff_me = me(staff_token)
    reviewer_me = me(reviewer_token)
    admin_id = admin_me["id"]
    staff_id = staff_me["id"]
    reviewer_id = reviewer_me["id"]

    if reviewer_id == staff_id:
        print(
            "WARN: REVIEWER_USER same as STAFF_USER — review flows that need "
            "distinct reviewer will be skipped."
        )

    results: list[tuple[str, str, str]] = []
    created_task_ids: list[str] = []
    created_template_ids: list[str] = []
    created_status_ids: list[str] = []

    try:
        # --- statuses list ---
        r = requests.get(f"{BASE}/api/tasks/statuses", headers=staff_h, timeout=30)
        record(results, "GET /tasks/statuses", r.status_code == 200, str(r.status_code))
        statuses = r.json() if r.status_code == 200 else []
        creation = next(
            (s for s in statuses if s.get("automation") == "CREATION"), None
        )
        completion = next(
            (s for s in statuses if s.get("automation") == "COMPLETION"), None
        )
        in_progress = next((s for s in statuses if s.get("name") == "In-Progress"), None)
        record(results, "seed CREATION/COMPLETION", bool(creation and completion))

        # --- staff 403 on admin create status ---
        r = requests.post(
            f"{BASE}/api/tasks/statuses",
            headers=staff_h,
            json={
                "name": STATUS_NAME,
                "colour": "#000000",
                "sort_order": 99,
                "automation": "NONE",
            },
            timeout=30,
        )
        record(results, "staff 403 POST /statuses", r.status_code == 403, str(r.status_code))

        # --- admin template CRUD ---
        r = requests.post(
            f"{BASE}/api/tasks/checklist-templates",
            headers=admin_h,
            json={
                "name": TEMPLATE_NAME,
                "items": ["Step A", "Step B"],
                "is_active": True,
            },
            timeout=30,
        )
        record(results, "admin create template", r.status_code == 200, str(r.status_code))
        if r.status_code == 200:
            created_template_ids.append(r.json()["id"])
        template_id = created_template_ids[0] if created_template_ids else None

        r = requests.post(
            f"{BASE}/api/tasks/checklist-templates",
            headers=staff_h,
            json={"name": "x", "items": []},
            timeout=30,
        )
        record(
            results,
            "staff 403 POST /checklist-templates",
            r.status_code == 403,
            str(r.status_code),
        )

        # --- create task ---
        due = (datetime.now(timezone.utc) + timedelta(days=2)).replace(tzinfo=None)
        create_body = {
            "title": "__test_task_create__",
            "description": "manual test",
            "priority": "HIGH",
            "rank": 10,
            "due_at": due.isoformat() + "Z",
            "recurrence": "NONE",
        }
        if reviewer_id != staff_id:
            create_body["reviewer_id"] = reviewer_id
        r = requests.post(
            f"{BASE}/api/tasks", headers=staff_h, json=create_body, timeout=30
        )
        record(results, "POST /tasks create", r.status_code == 200, str(r.status_code))
        task = r.json() if r.status_code == 200 else {}
        task_id = task.get("id")
        if task_id:
            created_task_ids.append(task_id)
        record(
            results,
            "create defaults assignee+CREATION",
            bool(
                task_id
                and task.get("assignee_id") == staff_id
                and creation
                and task.get("status_id") == creation["id"]
            ),
            task.get("code", ""),
        )

        # --- edit + activity ---
        if task_id:
            r = requests.patch(
                f"{BASE}/api/tasks/{task_id}",
                headers=staff_h,
                json={"title": "__test_task_edited__", "rank": 20},
                timeout=30,
            )
            record(results, "PATCH /tasks edit", r.status_code == 200, str(r.status_code))
            detail = r.json() if r.status_code == 200 else {}
            acts = detail.get("activity") or []
            field_acts = [
                a
                for a in acts
                if a.get("type") == "FIELD_CHANGED"
                and a.get("field") in ("title", "rank")
            ]
            record(
                results,
                "edit writes activity from/to",
                len(field_acts) >= 2,
                f"field_acts={len(field_acts)}",
            )

        # --- checklist import + tick ---
        if task_id and template_id:
            r = requests.post(
                f"{BASE}/api/tasks/{task_id}/checklist/import",
                headers=staff_h,
                json={"template_id": template_id},
                timeout=30,
            )
            record(
                results,
                "checklist import",
                r.status_code == 200 and len(r.json()) == 2,
                str(r.status_code),
            )
            items = r.json() if r.status_code == 200 else []
            if items:
                item_id = items[0]["id"]
                r = requests.patch(
                    f"{BASE}/api/tasks/{task_id}/checklist/{item_id}",
                    headers=staff_h,
                    json={"is_done": True},
                    timeout=30,
                )
                body = r.json() if r.status_code == 200 else {}
                record(
                    results,
                    "checklist tick done_by/done_at",
                    r.status_code == 200
                    and body.get("is_done") is True
                    and bool(body.get("done_by"))
                    and bool(body.get("done_at")),
                    str(r.status_code),
                )

        # --- comment ---
        if task_id:
            r = requests.post(
                f"{BASE}/api/tasks/{task_id}/comments",
                headers=staff_h,
                json={"text": "hello from manual test"},
                timeout=30,
            )
            record(
                results,
                "POST comment",
                r.status_code == 200 and r.json().get("type") == "COMMENT",
                str(r.status_code),
            )

        # --- review approve flow ---
        if task_id and reviewer_id != staff_id:
            r = requests.post(
                f"{BASE}/api/tasks/{task_id}/send-for-review",
                headers=staff_h,
                timeout=30,
            )
            record(
                results,
                "send-for-review",
                r.status_code == 200 and r.json().get("review_status") == "SENT",
                str(r.status_code),
            )
            r = requests.get(
                f"{BASE}/api/tasks",
                headers=reviewer_h,
                params={"scope": "reviews"},
                timeout=30,
            )
            ids = [i["id"] for i in (r.json().get("items") or [])] if r.status_code == 200 else []
            record(
                results,
                "scope=reviews sees SENT",
                r.status_code == 200 and task_id in ids,
                str(r.status_code),
            )
            r = requests.post(
                f"{BASE}/api/tasks/{task_id}/review",
                headers=reviewer_h,
                json={"decision": "APPROVE", "comment": "lgtm"},
                timeout=30,
            )
            body = r.json() if r.status_code == 200 else {}
            record(
                results,
                "review APPROVE → done",
                r.status_code == 200
                and body.get("review_status") == "APPROVED"
                and bool(body.get("completed_at"))
                and completion
                and body.get("status_id") == completion["id"],
                str(r.status_code),
            )

        # --- return flow on a fresh task ---
        if reviewer_id != staff_id and creation:
            due2 = (datetime.now(timezone.utc) + timedelta(days=3)).replace(tzinfo=None)
            r = requests.post(
                f"{BASE}/api/tasks",
                headers=staff_h,
                json={
                    "title": "__test_task_return__",
                    "reviewer_id": reviewer_id,
                    "due_at": due2.isoformat() + "Z",
                },
                timeout=30,
            )
            t2 = r.json() if r.status_code == 200 else {}
            t2_id = t2.get("id")
            if t2_id:
                created_task_ids.append(t2_id)
            if t2_id:
                requests.post(
                    f"{BASE}/api/tasks/{t2_id}/send-for-review",
                    headers=staff_h,
                    timeout=30,
                )
                r = requests.post(
                    f"{BASE}/api/tasks/{t2_id}/review",
                    headers=reviewer_h,
                    json={"decision": "RETURN", "comment": "fix"},
                    timeout=30,
                )
                body = r.json() if r.status_code == 200 else {}
                record(
                    results,
                    "review RETURN → In-Progress",
                    r.status_code == 200
                    and body.get("review_status") == "RETURNED"
                    and body.get("completed_at") is None
                    and (
                        not in_progress
                        or body.get("status_id") == in_progress["id"]
                    ),
                    str(r.status_code),
                )

        # --- recurring next instance ---
        if completion and creation:
            due3 = (datetime.now(timezone.utc) + timedelta(days=1)).replace(tzinfo=None)
            r = requests.post(
                f"{BASE}/api/tasks",
                headers=staff_h,
                json={
                    "title": "__test_task_recur__",
                    "recurrence": "WEEKLY",
                    "due_at": due3.isoformat() + "Z",
                },
                timeout=30,
            )
            parent = r.json() if r.status_code == 200 else {}
            parent_id = parent.get("id")
            if parent_id:
                created_task_ids.append(parent_id)
                # import checklist so child copies it
                if template_id:
                    requests.post(
                        f"{BASE}/api/tasks/{parent_id}/checklist/import",
                        headers=staff_h,
                        json={"template_id": template_id},
                        timeout=30,
                    )
                r = requests.patch(
                    f"{BASE}/api/tasks/{parent_id}",
                    headers=staff_h,
                    json={"status_id": completion["id"]},
                    timeout=30,
                )
                record(
                    results,
                    "complete recurring sets completed_at",
                    r.status_code == 200 and bool(r.json().get("completed_at")),
                    str(r.status_code),
                )
                # find child
                r = requests.get(
                    f"{BASE}/api/tasks",
                    headers=staff_h,
                    params={"scope": "my", "q": "__test_task_recur__", "page_size": 50},
                    timeout=30,
                )
                items = r.json().get("items") if r.status_code == 200 else []
                child = next(
                    (
                        i
                        for i in (items or [])
                        if i.get("parent_recurring_id") == parent_id
                    ),
                    None,
                )
                if child:
                    created_task_ids.append(child["id"])
                record(
                    results,
                    "recurring next instance",
                    bool(
                        child
                        and child.get("status_id") == creation["id"]
                        and child.get("recurrence") == "WEEKLY"
                    ),
                    child.get("code") if child else "no child",
                )
                if child:
                    d = requests.get(
                        f"{BASE}/api/tasks/{child['id']}",
                        headers=staff_h,
                        timeout=30,
                    )
                    cl = d.json().get("checklist") if d.status_code == 200 else []
                    record(
                        results,
                        "recurring checklist copied unticked",
                        isinstance(cl, list)
                        and len(cl) >= 1
                        and all(not c.get("is_done") for c in cl),
                        f"n={len(cl) if isinstance(cl, list) else 0}",
                    )

        # --- visibility my ---
        r = requests.get(
            f"{BASE}/api/tasks",
            headers=staff_h,
            params={"scope": "my", "q": "__test_task_", "page_size": 50},
            timeout=30,
        )
        record(
            results,
            "scope=my",
            r.status_code == 200 and r.json().get("total", 0) >= 1,
            str(r.status_code),
        )

        # --- scope=all admin vs staff ---
        r = requests.get(
            f"{BASE}/api/tasks",
            headers=admin_h,
            params={"scope": "all", "q": "__test_task_", "page_size": 50},
            timeout=30,
        )
        record(results, "scope=all admin", r.status_code == 200, str(r.status_code))
        r = requests.get(
            f"{BASE}/api/tasks",
            headers=staff_h,
            params={"scope": "all"},
            timeout=30,
        )
        record(results, "scope=all staff 403", r.status_code == 403, str(r.status_code))

        # --- team scope (optional) ---
        if manager_token and report_token:
            mgr_h = auth_headers(manager_token)
            r = requests.get(
                f"{BASE}/api/tasks",
                headers=mgr_h,
                params={"scope": "team"},
                timeout=30,
            )
            record(results, "scope=team manager", r.status_code == 200, str(r.status_code))

        # --- summary ---
        today = datetime.now(timezone.utc).date()
        r = requests.get(
            f"{BASE}/api/tasks/summary",
            headers=staff_h,
            params={
                "from": (today - timedelta(days=7)).isoformat(),
                "to": (today + timedelta(days=14)).isoformat(),
                "scope": "my",
            },
            timeout=30,
        )
        record(
            results,
            "GET /tasks/summary",
            r.status_code == 200 and "total" in (r.json() or {}),
            str(r.status_code),
        )

    finally:
        # cleanup tasks first (cascade children rows)
        for tid in reversed(created_task_ids):
            try:
                requests.delete(
                    f"{BASE}/api/tasks/{tid}", headers=admin_h, timeout=30
                )
            except Exception:
                pass
        for tid in created_template_ids:
            try:
                requests.delete(
                    f"{BASE}/api/tasks/checklist-templates/{tid}",
                    headers=admin_h,
                    timeout=30,
                )
            except Exception:
                pass
        for sid in created_status_ids:
            try:
                requests.delete(
                    f"{BASE}/api/tasks/statuses/{sid}",
                    headers=admin_h,
                    timeout=30,
                )
            except Exception:
                pass

    print("\n=== manual_test_tasks results ===")
    failed = 0
    for name, status, detail in results:
        extra = f" — {detail}" if detail else ""
        print(f"{status}: {name}{extra}")
        if status == "FAIL":
            failed += 1
    print(f"\n{len(results) - failed}/{len(results)} passed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
