"""
Manual API check of login sessions, lockout, logout, and revoke.

Reads the admin username from SESSION_TEST_ADMIN and asks for the password
with getpass. Creates its own throwaway user and deletes only that user.
Never prints passwords or tokens. Does not start or stop the server.
The revoke-all check logs out every other session on this server except the
admin session running the test, and skips other hide-manager accounts.

Idle revoke uses the SERVER setting SESSION_IDLE_MINUTES. This script cannot
change a running server. To test idle:
  1. Ask the person who runs the backend to restart it with SESSION_IDLE_MINUTES=1
  2. Set SESSION_TEST_IDLE=1 and run this script
  3. Restart the backend again with the normal idle time (default 10)

The X-Background check waits 61 seconds, because last_seen_at updates at most
once a minute.

PowerShell, from the repo root, with the API already running:
    $env:SESSION_TEST_ADMIN = "<admin username>"
    python tests/manual_test_sessions.py
"""
from __future__ import annotations

import getpass
import os
import secrets
import sys
import time
from datetime import datetime, timezone

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")
STAMP = datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S")
LOCK_MSG = "Too many attempts. Try again in 15 minutes."
results: list[tuple[str, bool]] = []


def record(name: str, ok: bool) -> None:
    results.append((name, ok))
    print(f"{'PASS' if ok else 'FAIL'}  {name}")


def need(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"Missing environment variable {name}")
    return value


def login(username: str, password: str):
    return requests.post(
        f"{BASE}/api/auth/login",
        json={"username": username, "password": password},
        timeout=30,
    )


def auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def main() -> int:
    admin_name = need("SESSION_TEST_ADMIN")
    admin_pw = getpass.getpass("Admin password: ")
    admin_login = login(admin_name, admin_pw)
    if admin_login.status_code != 200:
        raise SystemExit(f"Admin login failed HTTP {admin_login.status_code}")
    admin_token = admin_login.json()["access_token"]
    admin_h = auth(admin_token)
    me = requests.get(f"{BASE}/api/auth/me", headers=admin_h, timeout=30)
    if me.status_code != 200 or me.json().get("role") != "ADMIN":
        raise SystemExit("SESSION_TEST_ADMIN must be an ADMIN")

    username = f"_session_test_{STAMP}"
    password = secrets.token_urlsafe(12)
    user_id = None
    unknown = f"_session_nobody_{STAMP}"

    try:
        created = requests.post(
            f"{BASE}/api/users",
            headers=admin_h,
            json={"username": username, "full_name": "Session test", "password": password, "role": "USER"},
            timeout=30,
        )
        record("throwaway user created", created.status_code == 200)
        if created.status_code != 200:
            raise SystemExit("Could not create the throwaway user")
        user_id = created.json()["id"]

        codes = [login(username, "wrong-password").status_code for _ in range(3)]
        locked = login(username, password)
        record("three bad passwords are 401", codes == [401, 401, 401])
        record(
            "correct password while locked is 429",
            locked.status_code == 429 and locked.json().get("detail") == LOCK_MSG,
        )

        unknown_codes = [login(unknown, "wrong-password").status_code for _ in range(3)]
        unknown_locked = login(unknown, "wrong-password")
        record("unknown username failures are 401", unknown_codes == [401, 401, 401])
        record(
            "unknown username lock uses the same 429 message",
            unknown_locked.status_code == 429 and unknown_locked.json().get("detail") == LOCK_MSG,
        )

        unlocked = requests.post(f"{BASE}/api/admin/users/{user_id}/unlock", headers=admin_h, timeout=30)
        record("unlock", unlocked.status_code == 200)
        again = login(username, password)
        record("login works after unlock", again.status_code == 200)
        user_token = again.json().get("access_token") if again.status_code == 200 else ""

        out = requests.post(f"{BASE}/api/auth/logout", headers=auth(user_token), timeout=30)
        after = requests.get(f"{BASE}/api/auth/me", headers=auth(user_token), timeout=30)
        record("logout", out.status_code == 200)
        record("logout revokes the token", after.status_code == 401)

        fresh = login(username, password)
        user_token = fresh.json()["access_token"]
        revoked = requests.post(f"{BASE}/api/admin/sessions/revoke-all", headers=admin_h, timeout=30)
        dead = requests.get(f"{BASE}/api/auth/me", headers=auth(user_token), timeout=30)
        admin_still = requests.get(f"{BASE}/api/auth/me", headers=admin_h, timeout=30)
        record("revoke-all", revoked.status_code == 200)
        record("revoke-all ends the other session", dead.status_code == 401)
        record("revoke-all keeps the admin session", admin_still.status_code == 200)

        fresh = login(username, password)
        user_token = fresh.json()["access_token"]
        new_password = secrets.token_urlsafe(12)
        changed = requests.put(
            f"{BASE}/api/users/{user_id}",
            headers=admin_h,
            json={"username": username, "full_name": "Session test", "role": "USER", "password": new_password},
            timeout=30,
        )
        stale = requests.get(f"{BASE}/api/auth/me", headers=auth(user_token), timeout=30)
        record("password change", changed.status_code == 200)
        record("password change revokes the old token", stale.status_code == 401)
        password = new_password

        fresh = login(username, password)
        user_token = fresh.json()["access_token"]
        before = _last_seen(admin_h, user_id)
        print("Waiting 61 seconds so a normal request would be allowed to update last_seen.")
        time.sleep(61)
        bg = requests.get(
            f"{BASE}/api/auth/me",
            headers={**auth(user_token), "X-Background": "1"},
            timeout=30,
        )
        mid = _last_seen(admin_h, user_id)
        normal = requests.get(f"{BASE}/api/auth/me", headers=auth(user_token), timeout=30)
        after_seen = _last_seen(admin_h, user_id)
        record("background request succeeds", bg.status_code == 200)
        record("X-Background does not refresh last_seen", before is not None and mid == before)
        record("normal request refreshes last_seen", normal.status_code == 200 and after_seen != mid)

        if os.environ.get("SESSION_TEST_IDLE", "").strip() == "1":
            idle_login = login(username, password)
            idle_token = idle_login.json().get("access_token") if idle_login.status_code == 200 else ""
            print("Waiting 70 seconds for the 1-minute idle limit.")
            time.sleep(70)
            idle = requests.get(f"{BASE}/api/auth/me", headers=auth(idle_token), timeout=30)
            record(
                "idle revoke",
                idle.status_code == 401 and idle.json().get("detail") == "Session expired",
            )
        else:
            print("SKIP  idle revoke (set SESSION_TEST_IDLE=1 after the server is started with SESSION_IDLE_MINUTES=1)")
    finally:
        if user_id:
            requests.delete(f"{BASE}/api/users/{user_id}", headers=admin_h, timeout=30)

    failed = sum(1 for _, ok in results if not ok)
    print(f"SUMMARY: {len(results) - failed} passed, {failed} failed")
    return 1 if failed else 0


def _last_seen(admin_h: dict, user_id: str):
    res = requests.get(f"{BASE}/api/admin/sessions", headers=admin_h, timeout=30)
    if res.status_code != 200:
        return None
    for row in res.json():
        if row.get("user_id") == user_id:
            return row.get("last_seen_at")
    return None


if __name__ == "__main__":
    sys.exit(main())
