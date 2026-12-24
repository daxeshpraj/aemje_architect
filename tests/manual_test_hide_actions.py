"""
Manual check of hide / unhide and owner-account protection.

Reads usernames from the environment and asks for passwords with getpass.
Never prints passwords or tokens. Creates its own throwaway projects and user,
then deletes only those. Does not start or stop the server.

The rate-limit check locks the OWNER login out of hide/unhide for 15 minutes.

PowerShell, from the repo root, with the API already running:
    $env:HIDE_TEST_OWNER = "<owner username>"
    $env:HIDE_TEST_ADMIN = "<normal admin username>"
    python tests/manual_test_hide_actions.py
"""
from __future__ import annotations

import getpass
import os
import secrets
import sys
from datetime import datetime, timezone

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")
STAMP = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
results: list[tuple[str, bool]] = []


def record(name: str, ok: bool) -> None:
    results.append((name, ok))
    print(f"{'PASS' if ok else 'FAIL'}  {name}")


def need(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"Missing environment variable {name}")
    return value


def login(username: str, password: str) -> dict:
    res = requests.post(
        f"{BASE}/api/auth/login",
        json={"username": username, "password": password},
        timeout=30,
    )
    if res.status_code != 200:
        raise SystemExit(f"Login failed for one of the test accounts (HTTP {res.status_code})")
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def call(method: str, path: str, headers: dict, **kwargs):
    return requests.request(method, f"{BASE}/api{path}", headers=headers, timeout=30, **kwargs)


def create_project(headers: dict, suffix: str) -> str:
    res = call(
        "POST",
        "/projects",
        headers,
        json={
            "name": f"_hide_test_{STAMP}_{suffix}",
            "client_name": f"_hide_test_client_{STAMP}",
            "project_type": "TURNKEY",
            "contract_amount": 1,
            "status": "ACTIVE",
            "start_date": datetime.now(timezone.utc).replace(tzinfo=None).isoformat(),
        },
    )
    if res.status_code != 200:
        raise SystemExit(f"Could not create throwaway project (HTTP {res.status_code})")
    return res.json()["id"]


def _cleanup(owner_h, admin_h, owner_pw, project_ids, user_id) -> None:
    if project_ids:
        call("POST", "/projects/unhide", owner_h, json={"project_ids": project_ids, "password": owner_pw})
    for pid in project_ids:
        call("DELETE", f"/projects/{pid}", admin_h)
    if user_id:
        call("DELETE", f"/users/{user_id}", admin_h)
    leftover = [pid for pid in project_ids if call("GET", f"/projects/{pid}", admin_h).status_code == 200]
    if leftover:
        print(f"Cleanup left {len(leftover)} throwaway project(s): {', '.join(leftover)}")


def main() -> int:
    owner_name = need("HIDE_TEST_OWNER")
    admin_name = need("HIDE_TEST_ADMIN")
    if owner_name.casefold() == admin_name.casefold():
        raise SystemExit("Owner and admin usernames must differ")

    owner_pw = getpass.getpass("Owner password: ")
    admin_pw = getpass.getpass("Admin password: ")
    owner_h = login(owner_name, owner_pw)
    admin_h = login(admin_name, admin_pw)

    me = call("GET", "/auth/me", owner_h).json()
    if not me.get("can_manage_hidden"):
        raise SystemExit("HIDE_TEST_OWNER is not a hide manager on this server")
    admin_me = call("GET", "/auth/me", admin_h).json()
    if admin_me.get("role") != "ADMIN" or admin_me.get("can_manage_hidden"):
        raise SystemExit("HIDE_TEST_ADMIN must be an ADMIN who is not a hide manager")

    project_ids: list[str] = []
    user_id = None
    throwaway_pw = secrets.token_urlsafe(12)
    throwaway_name = f"_hide_test_user_{STAMP}"

    try:
        # Non-owners must not see the routes.
        for path in ("/projects/hide", "/projects/unhide"):
            res = call("POST", path, admin_h, json={"project_ids": ["x"], "password": "x"})
            record(f"admin {path} -> 404", res.status_code == 404)
        res = call("GET", "/projects/hide-log", admin_h)
        record("admin hide-log -> 404", res.status_code == 404)
        res = requests.post(f"{BASE}/api/projects/hide", json={"project_ids": ["x"], "password": "x"}, timeout=30)
        record("no login hide -> 404", res.status_code == 404)

        p1 = create_project(admin_h, "a")
        p2 = create_project(admin_h, "b")
        project_ids.extend([p1, p2])

        res = call("POST", "/projects/hide", owner_h, json={"project_ids": [p1], "password": "wrong-password"})
        record(
            "wrong password -> 403",
            res.status_code == 403 and res.json().get("detail") == "Password incorrect",
        )
        still = call("GET", f"/projects/{p1}", admin_h)
        record("wrong password changed nothing", still.status_code == 200)

        res = call("POST", "/projects/hide", owner_h, json={"project_ids": [p1, "missing-id"], "password": owner_pw})
        record("unknown id -> 404", res.status_code == 404)
        record("unknown id changed nothing", call("GET", f"/projects/{p1}", admin_h).status_code == 200)

        res = call("POST", "/projects/hide", owner_h, json={"project_ids": [p1], "password": owner_pw})
        body = res.json() if res.status_code == 200 else {}
        record("hide one", res.status_code == 200 and body.get("changed") == 1 and body.get("skipped") == 0)
        record("hidden project is 404 for admin", call("GET", f"/projects/{p1}", admin_h).status_code == 404)

        res = call("POST", "/projects/hide", owner_h, json={"project_ids": [p1, p2], "password": owner_pw})
        body = res.json() if res.status_code == 200 else {}
        record("hide many skips the already hidden", body.get("changed") == 1 and body.get("skipped") == 1)
        record("second project hidden", call("GET", f"/projects/{p2}", admin_h).status_code == 404)

        res = call("POST", "/projects/unhide", owner_h, json={"project_ids": [p1], "password": owner_pw})
        body = res.json() if res.status_code == 200 else {}
        record("unhide one", body.get("changed") == 1 and body.get("skipped") == 0)
        record("unhidden project visible again", call("GET", f"/projects/{p1}", admin_h).status_code == 200)

        res = call("POST", "/projects/unhide", owner_h, json={"project_ids": [p1, p2], "password": owner_pw})
        body = res.json() if res.status_code == 200 else {}
        record("unhide many skips the already visible", body.get("changed") == 1 and body.get("skipped") == 1)

        log = call("GET", "/projects/hide-log", owner_h)
        rows = log.json() if log.status_code == 200 else []
        ours = [r for r in rows if r.get("project_id") in project_ids]
        actions = sorted(r.get("action") for r in ours)
        record(
            "hide-log has one row per change",
            log.status_code == 200
            and len(ours) == 4
            and actions == ["HIDE", "HIDE", "UNHIDE", "UNHIDE"]
            and all(r.get("user") == owner_name and r.get("project_name") and r.get("time") for r in ours),
        )

        # Owner-account protection. The owner's password, name and role stay as they are.
        owner_id = me.get("id")
        res = call(
            "PUT",
            f"/users/{owner_id}",
            admin_h,
            json={"username": owner_name, "full_name": me.get("full_name") or owner_name, "role": me.get("role"), "password": "should-not-apply"},
        )
        record("admin cannot change owner password", res.status_code == 403 and res.json().get("detail") == "This account is protected")
        record("owner password still works", login(owner_name, owner_pw) is not None)

        res = call(
            "PUT",
            f"/users/{owner_id}",
            admin_h,
            json={"username": owner_name + "_x", "full_name": me.get("full_name") or owner_name, "role": me.get("role")},
        )
        record("admin cannot rename owner", res.status_code == 403)
        res = call(
            "PUT",
            f"/users/{owner_id}",
            admin_h,
            json={"username": owner_name, "full_name": me.get("full_name") or owner_name, "role": "USER"},
        )
        record("admin cannot change owner role", res.status_code == 403)
        res = call("DELETE", f"/users/{owner_id}", admin_h)
        record("admin cannot delete owner", res.status_code == 403)

        res = call(
            "POST",
            "/users",
            admin_h,
            json={"username": owner_name.swapcase() or owner_name.upper(), "full_name": "x", "password": throwaway_pw, "role": "USER"},
        )
        record("cannot create a user named like the owner", res.status_code == 400)

        created = call(
            "POST",
            "/users",
            admin_h,
            json={"username": throwaway_name, "full_name": "Hide test", "password": throwaway_pw, "role": "USER"},
        )
        record("throwaway user created", created.status_code == 200)
        if created.status_code == 200:
            user_id = created.json()["id"]
            res = call(
                "PUT",
                f"/users/{user_id}",
                admin_h,
                json={"username": admin_name.upper(), "full_name": "Hide test", "role": "USER"},
            )
            record("cannot rename onto an existing username, ignoring case", res.status_code == 400)

        # Remove throwaway data before the lockout, which blocks unhide for 15 minutes.
        _cleanup(owner_h, admin_h, owner_pw, project_ids, user_id)
        project_ids.clear()
        user_id = None

        # Rate limit last: five wrong passwords, then the next try is 429.
        # A successful call above cleared earlier failures. Password is checked first,
        # so a made-up id is enough.
        codes = []
        for _ in range(5):
            codes.append(
                call("POST", "/projects/hide", owner_h, json={"project_ids": ["missing-id"], "password": "wrong-password"}).status_code
            )
        locked = call("POST", "/projects/hide", owner_h, json={"project_ids": ["missing-id"], "password": owner_pw})
        record("five wrong passwords are 403", codes == [403, 403, 403, 403, 403])
        record("next try is 429", locked.status_code == 429)
        print("The owner login is locked out of hide/unhide for 15 minutes.")
    finally:
        if project_ids or user_id:
            _cleanup(owner_h, admin_h, owner_pw, project_ids, user_id)

    failed = sum(1 for _, ok in results if not ok)
    print(f"SUMMARY: {len(results) - failed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
