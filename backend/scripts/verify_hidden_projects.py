"""
One-off end-to-end check of "hidden projects" against a RUNNING local API.

Runs ONLY against the database named aemje_prod_copy (DATABASE_URL from the
environment). The API server must use that same database, have the OWNER
username in HIDE_MANAGERS, and already be running.

It temporarily sets project.is_hidden = true for the ids in the report, checks
the API as three callers, and always sets them back to false.

Usage (PowerShell, from backend/):
    $env:DATABASE_URL = "postgresql+asyncpg://USER:PASS@HOST:5432/aemje_prod_copy"
    python scripts/verify_hidden_projects.py `
        --report "D:\\...\\reports\\hide_impact_<timestamp>" `
        --api http://localhost:8000/api

Output: PASS/FAIL lines and a summary. Only counts and project ids are printed.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import getpass
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

import asyncpg
import requests
from sqlalchemy.engine import make_url

REQUIRED_DB = "aemje_prod_copy"
SHOW_HEADER = {"X-Show-Hidden": "1"}
NO_SUCH_BACKUP = "aemje_architect_db_19000101_000000.backup"
TOLERANCE = 0.011
PERIODS = ["2025", "2026", "all years"]
# report metric -> GET /analytics/dashboard field
DASHBOARD_FIELDS = {
    "total_revenue": "total_revenue",
    "total_vendor_payments (vendor + staff EXPENSE)": "total_vendor_payments",
    "total_general_expenses": "total_general_expenses",
    "total_profit": "total_profit",
    "total_projects": "total_projects",
    "active_projects": "active_projects",
    "total_inquiries (not project-linked)": "total_inquiries",
    "converted_leads (not project-linked)": "converted_leads",
}
LIST_ENDPOINTS = [
    "/projects", "/customer-payments", "/vendor-payments", "/loose-expenses",
    "/purchases", "/vendors", "/customers", "/inquiries",
]

results: list[bool] = []


class Abort(Exception):
    """Message must be safe to print (no names, amounts or secrets)."""


def check(label: str, problems: int = 0, project_ids=()) -> bool:
    ok = problems == 0
    results.append(ok)
    line = f"{'PASS' if ok else 'FAIL'}  {label}"
    if not ok:
        line += f"  [{problems} problem(s)]"
        ids = sorted(set(project_ids))
        if ids:
            line += f"  project ids: {', '.join(ids)}"
    print(line)
    return ok


def norm(value) -> str:
    return re.sub(r"\s+", " ", (value or "").strip()).lower()


def num(value) -> float:
    return float(value or 0)


def same(a, b) -> bool:
    return a is not None and abs(num(a) - num(b)) <= TOLERANCE


def word_pattern(name: str) -> re.Pattern:
    body = r"\s+".join(re.escape(word) for word in name.split(" "))
    return re.compile(r"(?<!\w)" + body + r"(?!\w)", re.I)


# --- database ----------------------------------------------------------------

def database_params() -> dict:
    raw = (os.environ.get("DATABASE_URL") or "").strip().strip('"').strip("'")
    if not raw:
        raise Abort("Refusing: DATABASE_URL is not set in the environment")
    try:
        url = make_url(raw)
    except Exception:
        raise Abort("Refusing: DATABASE_URL is not a valid URL")
    if url.database != REQUIRED_DB:
        raise Abort(f"Refusing: only runs on {REQUIRED_DB}")
    return {
        "host": url.host, "port": url.port or 5432, "user": url.username,
        "password": url.password, "database": url.database,
    }


def with_db(params: dict, work):
    async def run():
        conn = await asyncpg.connect(**params)
        try:
            if await conn.fetchval("select current_database()") != REQUIRED_DB:
                raise Abort(f"Refusing: connected database is not {REQUIRED_DB}")
            return await work(conn)
        finally:
            await conn.close()

    return asyncio.run(run())


async def read_facts(conn, ids: list[str]) -> dict:
    has_column = await conn.fetchval(
        "select count(*) from information_schema.columns where table_schema='public' "
        "and table_name='project' and column_name='is_hidden'"
    )
    if not has_column:
        raise Abort("Refusing: project.is_hidden is missing (apply migration a9c1d2e3f4b5)")

    projects = await conn.fetch(
        "select id::text as id, name, client_name, is_hidden from project"
    )
    known = {p["id"] for p in projects}
    if set(ids) - known:
        raise Abort(f"Refusing: {len(set(ids) - known)} report id(s) not in the database")
    others = [p["id"] for p in projects if p["is_hidden"] and p["id"] not in set(ids)]
    if others:
        raise Abort(f"Refusing: {len(others)} project(s) outside the report are already hidden")

    # Rows that must disappear: row id -> project id
    hidden_rows: dict[str, str] = {}
    for table in ("customerpayment", "vendorpayment", "vendorcontract", "looseexpense",
                  "loosepurchase", "stafftransaction", "task"):
        if await conn.fetchval("select to_regclass($1)", f"public.{table}") is None:
            continue
        for row in await conn.fetch(
            f"select id::text as id, project_id::text as pid from {table} "
            "where project_id::text = any($1::text[])", ids,
        ):
            hidden_rows[row["id"]] = row["pid"]

    task_codes: dict[str, str] = {}
    if await conn.fetchval("select to_regclass('public.task')") is not None:
        for row in await conn.fetch(
            "select code, project_id::text as pid from task "
            "where project_id::text = any($1::text[]) and code is not null", ids,
        ):
            task_codes[row["code"]] = row["pid"]

    # Customers whose matching projects are all in the hide set
    by_client: dict[str, list[str]] = defaultdict(list)
    for p in projects:
        by_client[(p["client_name"] or "").strip().lower()].append(p["id"])
    hidden_customers: dict[str, list[str]] = {}
    for row in await conn.fetch("select id::text as id, name from customer"):
        matches = by_client.get((row["name"] or "").strip().lower(), [])
        if matches and set(matches) <= set(ids):
            hidden_customers[row["id"]] = matches

    hidden_inquiries: dict[str, list[str]] = {}
    inquiry_counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])  # total, converted
    for row in await conn.fetch(
        "select id::text as id, customer_id::text as cid, "
        "extract(year from inquiry_date)::int as y, upper(status::text) as st "
        "from inquiry where customer_id::text = any($1::text[])", list(hidden_customers),
    ):
        hidden_inquiries[row["id"]] = hidden_customers[row["cid"]]
        for period in (str(row["y"]), "all years"):
            inquiry_counts[period][0] += 1
            inquiry_counts[period][1] += row["st"] == "CONVERTED"

    vendor_projects: dict[str, set[str]] = defaultdict(set)
    for table in ("vendorpayment", "vendorcontract"):
        for row in await conn.fetch(
            f"select vendor_id::text as vid, project_id::text as pid from {table}"
        ):
            vendor_projects[row["vid"]].add(row["pid"])

    hidden = [p for p in projects if p["id"] in set(ids)]
    remaining = [p for p in projects if p["id"] not in set(ids)]
    return {
        "hidden_names": {p["id"]: norm(p["name"]) for p in hidden},
        "remaining_names": [norm(p["name"]) for p in remaining if p["name"]],
        "remaining_texts": [norm(v) for p in remaining for v in (p["name"], p["client_name"]) if v],
        "remaining_ids": {p["id"] for p in remaining},
        "client_projects": {
            key: [p["id"] for p in projects if norm(p["client_name"]) == key]
            for key in {norm(p["client_name"]) for p in projects}
        },
        "hidden_rows": hidden_rows,
        "task_codes": task_codes,
        "hidden_customers": hidden_customers,
        "hidden_inquiries": hidden_inquiries,
        "inquiry_counts": inquiry_counts,
        "vendor_projects": vendor_projects,
    }


async def set_hidden(conn, ids: list[str], value: bool) -> int:
    async with conn.transaction():
        status = await conn.execute(
            "update project set is_hidden = $1 where id::text = any($2::text[])", value, ids
        )
    return int(status.split()[-1])


async def hidden_count(conn) -> int:
    return await conn.fetchval("select count(*) from project where is_hidden")


# --- report ------------------------------------------------------------------

def read_csv(folder: Path, name: str) -> list[dict]:
    path = folder / name
    if not path.is_file():
        raise Abort(f"Refusing: report file missing: {name}")
    with path.open(newline="", encoding="utf-8-sig") as fh:
        return list(csv.DictReader(fh))


def read_report(folder: Path) -> dict:
    ids = [r["project_id"] for r in read_csv(folder, "01_hidden_projects.csv")]
    if not ids:
        raise Abort("Refusing: the report lists no hidden projects")
    dashboard = {(r["year"], r["metric"]): r for r in read_csv(folder, "03_dashboard.csv")}
    missing = [1 for p in PERIODS for m in DASHBOARD_FIELDS if (p, m) not in dashboard]
    if missing:
        raise Abort("Refusing: 03_dashboard.csv needs 2025, 2026 and all years")
    return {
        "ids": ids,
        "dashboard": dashboard,
        "vendors": read_csv(folder, "04_vendor_balances.csv"),
        "clients": read_csv(folder, "05_client_balances.csv"),
    }


# --- API ---------------------------------------------------------------------

class Api:
    def __init__(self, base: str, label: str):
        self.base = base.rstrip("/")
        self.label = label
        self.http = requests.Session()
        self.http.trust_env = False
        self.me: dict = {}

    def login(self):
        print(f"\nLogin: {self.label}")
        username = input("  username: ").strip()
        password = getpass.getpass("  password: ")
        res = self.http.post(
            f"{self.base}/auth/login",
            json={"username": username, "password": password}, timeout=30,
        )
        if res.status_code != 200:
            raise Abort(f"Login failed for {self.label} (HTTP {res.status_code})")
        self.http.headers["Authorization"] = f"Bearer {res.json()['access_token']}"
        self.me = self.call("GET", "/auth/me").json()

    def call(self, method: str, path: str, show: bool = False, **kwargs):
        return self.http.request(
            method, self.base + path, headers=SHOW_HEADER if show else None,
            timeout=120, **kwargs,
        )


def get_json(api: Api, path: str, **kwargs):
    res = api.call("GET", path, **kwargs)
    return res.json() if res.status_code == 200 else None


def all_tasks(api: Api):
    items, page = [], 1
    while True:
        data = get_json(api, "/tasks", params={"scope": "all", "page": page, "page_size": 200})
        if data is None:
            return None
        items += data["items"]
        if not data["items"] or len(items) >= data["total"]:
            return items
        page += 1


def leaked_projects(payload, facts) -> set[str]:
    """Hidden project ids that show through a response: by id, row id, name or task code."""
    blob = json.dumps(payload, ensure_ascii=False)
    found = {pid for pid in facts["hidden_names"] if pid in blob}
    found |= {pid for row_id, pid in facts["hidden_rows"].items() if row_id in blob}

    strings: list[str] = []

    def walk(node):
        if isinstance(node, dict):
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)
        elif isinstance(node, str):
            strings.append(norm(node))

    walk(payload)
    text = "\n".join(strings)
    for code, pid in facts["task_codes"].items():
        if re.search(r"(?<![\w-])" + re.escape(code) + r"(?![\w-])", text, re.I):
            found.add(pid)
    for pid, name in facts["hidden_names"].items():
        if not name or name in facts["remaining_names"]:
            continue  # indistinguishable from a visible project
        cleaned = text
        for other in facts["remaining_names"]:
            if name in other:
                cleaned = cleaned.replace(other, " ")
        if word_pattern(name).search(cleaned):
            found.add(pid)
    return found


# --- checks ------------------------------------------------------------------

def check_dashboard(api: Api, report, facts, who: str, side: str, show: bool = False):
    for period in PERIODS:
        params = {} if period == "all years" else {"year": int(period)}
        data = get_json(api, "/analytics/dashboard", show=show, params=params)
        bad = 0
        for metric, field in DASHBOARD_FIELDS.items():
            expected = num(report["dashboard"][(period, metric)][side])
            # The report does not remove inquiries of hidden-only clients; the API does.
            if side == "after" and field in ("total_inquiries", "converted_leads"):
                index = 0 if field == "total_inquiries" else 1
                expected -= facts["inquiry_counts"].get(period, [0, 0])[index]
            if data is None or not same(data.get(field), expected):
                bad += 1
        check(f"{who}: dashboard {period} equals report '{side}'", bad)


def check_lists(api: Api, facts, who: str):
    for path in LIST_ENDPOINTS + ["/tasks", "/notifications"]:
        if path == "/tasks":
            data = all_tasks(api)
        elif path == "/notifications":
            data = get_json(api, path, params={"limit": 100})
        else:
            data = get_json(api, path)
        if data is None:
            check(f"{who}: GET {path} answered 200", 1)
            continue
        leaks = leaked_projects(data, facts)
        check(f"{who}: GET {path} shows no hidden project", len(leaks), leaks)

        if path == "/projects":
            got = {p["id"] for p in data}
            wrong = got ^ facts["remaining_ids"]
            check(
                f"{who}: project count is the remaining count "
                f"({len(data)} of {len(facts['remaining_ids'])})",
                len(wrong) + abs(len(data) - len(got)), wrong,
            )
        if path in ("/customers", "/inquiries"):
            expected_gone = facts["hidden_customers" if path == "/customers" else "hidden_inquiries"]
            shown = [r["id"] for r in data if r["id"] in expected_gone]
            check(
                f"{who}: GET {path} leaves out records of hidden-only clients",
                len(shown), [p for i in shown for p in expected_gone[i]],
            )


def check_vendor_balances(api: Api, report, facts, who: str):
    vendors = get_json(api, "/vendors")
    payments = get_json(api, "/vendor-payments")
    contracts = get_json(api, "/vendor-contracts")
    if vendors is None or payments is None or contracts is None:
        check(f"{who}: vendor endpoints answered 200", 1)
        return
    paid, contracted = defaultdict(float), defaultdict(float)
    for row in payments:
        paid[row["vendor_id"]] += num(row["amount"])
    for row in contracts:
        contracted[row["vendor_id"]] += num(row["contract_amount"])

    bad = [
        r["vendor_id"] for r in report["vendors"]
        if not (
            same(contracted[r["vendor_id"]], r["contract_after"])
            and same(paid[r["vendor_id"]], r["paid_after"])
            and same(contracted[r["vendor_id"]] - paid[r["vendor_id"]], r["balance_after"])
        )
    ]
    check(
        f"{who}: vendor balances match 'after' ({len(report['vendors'])} vendors)",
        len(bad), [p for v in bad for p in facts["vendor_projects"].get(v, ())],
    )
    expected = {r["vendor_id"] for r in report["vendors"] if r["hidden_only"] != "YES"}
    wrong = {v["id"] for v in vendors} ^ expected
    check(
        f"{who}: vendor list leaves out hidden-only vendors",
        len(wrong), [p for v in wrong for p in facts["vendor_projects"].get(v, ())],
    )


def check_client_balances(api: Api, report, facts, who: str):
    projects = get_json(api, "/projects")
    if projects is None:
        check(f"{who}: client balances (projects list unavailable)", 1)
        return
    # count, revised, received, outstanding, net
    actual: dict[str, list[float]] = defaultdict(lambda: [0, 0.0, 0.0, 0.0, 0.0])
    failed_calls = []
    for p in projects:
        data = get_json(api, f"/analytics/project/{p['id']}")
        if data is None:
            failed_calls.append(p["id"])
            continue
        row = actual[norm(p["client_name"])]
        row[0] += 1
        row[1] += num(data["revised_contract_amount"])
        row[2] += num(data["total_received"])
        row[3] += num(data["outstanding_balance"])
        row[4] += num(data["revised_contract_amount"]) - num(data["total_received"])
    check(f"{who}: project analytics answered 200", len(failed_calls), failed_calls)

    columns = ["projects_after", "revised_contract_after", "received_after",
               "outstanding_after", "net_balance_after"]
    expected = {norm(r["client"]): [num(r[c]) for c in columns] for r in report["clients"]}
    bad = []
    for key in set(expected) | set(actual):
        want = expected.get(key, [0] * 5)
        have = actual.get(key, [0] * 5)
        # Sums of values rounded in the report; allow a little more slack.
        if any(abs(a - b) > 0.05 for a, b in zip(have, want)):
            bad.append(key)
    check(
        f"{who}: client balances match 'after' ({len(expected)} clients)",
        len(bad), [p for k in bad for p in facts["client_projects"].get(k, ())],
    )


def check_search(api: Api, facts, who: str):
    bad, searched, skipped, shared = [], 0, 0, 0
    for pid, name in facts["hidden_names"].items():
        if len(name) < 2:
            skipped += 1
            continue
        data = get_json(api, "/search", params={"q": name, "limit": 50})
        searched += 1
        if data is None:
            bad.append(pid)
            continue
        if not data["groups"]:
            continue
        # A visible project may legitimately contain the same words.
        if any(name in other for other in facts["remaining_texts"]):
            shared += 1
            blob = json.dumps(data["groups"])
            hidden_ids = list(facts["hidden_names"]) + list(facts["hidden_rows"])
            if any(i in blob for i in hidden_ids):
                bad.append(pid)
        else:
            bad.append(pid)
    check(
        f"{who}: search finds nothing for hidden names (searched {searched}, "
        f"shared with a visible project {shared}, too short {skipped})",
        len(bad), bad,
    )


def check_backups(api: Api, who: str, expected: int):
    listing = api.call("GET", "/admin/backups").status_code
    check(f"{who}: GET /admin/backups -> {expected}", listing != expected)
    if expected != 403:
        return  # never create or delete backups for an allowed user
    check(
        f"{who}: GET backup file -> 403",
        api.call("GET", f"/admin/backups/{NO_SUCH_BACKUP}").status_code != 403,
    )
    check(
        f"{who}: DELETE backup -> 403",
        api.call("DELETE", f"/admin/backups/{NO_SUCH_BACKUP}").status_code != 403,
    )
    # POST would really run pg_dump if it were not blocked: only try it when safe.
    blocked = listing == 403
    check(
        f"{who}: POST /admin/backups -> 403",
        not blocked or api.call("POST", "/admin/backups").status_code != 403,
    )


def check_as_hidden(api: Api, report, facts, who: str, backup_status: int):
    check_dashboard(api, report, facts, who, "after")
    check_lists(api, facts, who)
    check_vendor_balances(api, report, facts, who)
    check_client_balances(api, report, facts, who)
    check_search(api, facts, who)
    wrong = [i for i in report["ids"] if api.call("GET", f"/projects/{i}").status_code != 404]
    check(f"{who}: hidden project detail -> 404", len(wrong), wrong)
    check_backups(api, who, backup_status)


def check_owner_showing(owner: Api, report, facts):
    who = "OWNER showing hidden"
    check_dashboard(owner, report, facts, who, "before", show=True)
    wrong = [
        i for i in report["ids"]
        if owner.call("GET", f"/projects/{i}", show=True).status_code != 200
    ]
    check(f"{who}: hidden project detail -> 200", len(wrong), wrong)


def ensure_same_database(owner: Api, ids: list[str]):
    """The API must see the flag we just set, or it is using another database."""
    res = owner.call("GET", f"/projects/{ids[0]}", show=True)
    if res.status_code != 200 or res.json().get("is_hidden") is not True:
        raise Abort("Stopping: the API does not see the change. Is the server using "
                    f"{REQUIRED_DB} and the hidden-projects code?")


# --- main --------------------------------------------------------------------

def run() -> None:
    ap = argparse.ArgumentParser(description="Verify hidden projects (aemje_prod_copy only).")
    ap.add_argument("--report", required=True, help="path to a hide_impact_<timestamp> folder")
    ap.add_argument("--api", required=True, help="e.g. http://localhost:8000/api")
    args = ap.parse_args()

    db = database_params()
    report = read_report(Path(args.report))
    ids = report["ids"]
    facts = with_db(db, lambda c: read_facts(c, ids))

    owner = Api(args.api, "OWNER (listed in HIDE_MANAGERS)")
    owner.login()
    if not owner.me.get("can_manage_hidden"):
        raise Abort("Refusing: the OWNER login is not a hide manager on this server")
    admin = Api(args.api, "NORMAL ADMIN (not in HIDE_MANAGERS)")
    admin.login()
    if admin.me.get("role") != "ADMIN" or admin.me.get("can_manage_hidden"):
        raise Abort("Refusing: the second login must be an ADMIN who is not a hide manager")
    # Backups need ADMIN and hide manager; the show-hidden header does not matter.
    owner_backup_status = 200 if owner.me.get("role") == "ADMIN" else 403

    print(f"\nHiding {len(ids)} project(s) in {REQUIRED_DB} for the duration of the checks\n")
    try:
        changed = with_db(db, lambda c: set_hidden(c, ids, True))
        if changed != len(ids):
            raise Abort(f"Stopping: {changed} row(s) updated, expected {len(ids)}")
        ensure_same_database(owner, ids)
        check_as_hidden(admin, report, facts, "NORMAL ADMIN", 403)
        check_as_hidden(owner, report, facts, "OWNER without header", owner_backup_status)
        check_owner_showing(owner, report, facts)
    finally:
        try:
            with_db(db, lambda c: set_hidden(c, ids, False))
            left = with_db(db, hidden_count)
            print(f"\nHidden projects after restore: {left}")
            check("restore: no project is left hidden", left)
        except BaseException:
            results.append(False)
            print(f"\nRESTORE FAILED. Run on {REQUIRED_DB}: "
                  "UPDATE project SET is_hidden = false WHERE is_hidden;")
            raise


def main() -> int:
    code = 0
    try:
        run()
    except Abort as exc:
        print(exc)
        code = 1
    except KeyboardInterrupt:
        print("\nInterrupted")
        code = 1
    except Exception as exc:
        # Messages can contain names or URLs, so print only the type.
        print(f"Error: {type(exc).__name__}")
        code = 1
    if results:
        failed = results.count(False)
        print(f"SUMMARY: {len(results) - failed} passed, {failed} failed"
              + ("" if code == 0 else " (run did not complete)"))
        code = code or (1 if failed else 0)
    return code


if __name__ == "__main__":
    sys.exit(main())
