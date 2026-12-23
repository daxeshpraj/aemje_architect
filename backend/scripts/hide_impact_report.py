"""
READ-ONLY impact report for the "hide projects" feature.

Runs ONLY against the database named aemje_prod_copy (DATABASE_URL from the
environment). It never writes to the database: the session is opened with
default_transaction_read_only=on, in one REPEATABLE READ snapshot, and is
rolled back at the end.

"To hide" set:
  * default            : every project whose status is COMPLETED
  * --ids id1,id2,...  : exactly these project ids (replaces the default)

Output: a Markdown report plus CSV files in
    D:\\Daxesh Data\\Daxesh Project\\Aemje\\reports\\hide_impact_<timestamp>\\
(override the parent folder with --out-base). The script refuses to write
anywhere inside a git repository. Only the output folder path is printed.

Usage (PowerShell, from backend/):
    $env:DATABASE_URL = "postgresql+asyncpg://USER:PASS@HOST:5432/aemje_prod_copy"
    python scripts/hide_impact_report.py
    python scripts/hide_impact_report.py --ids <id1>,<id2>
    python scripts/hide_impact_report.py --years 2025,2026
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import os
import re
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

REQUIRED_DB = "aemje_prod_copy"
DEFAULT_OUT_BASE = Path(r"D:\Daxesh Data\Daxesh Project\Aemje\reports")
REPO_ROOT = Path(__file__).resolve().parents[2]

# Tables linked to project (docs/hide_projects_discovery.md, section 1).
# (table, [amount column candidates], note)
LINKED_TABLES = [
    ("customerpayment", ["amount"], "client payments"),
    ("vendorpayment", ["amount"], "agency payments"),
    ("vendorcontract", ["contract_amount"], "agency contracts"),
    ("looseexpense", ["amount"], "loose agency expenses"),
    ("loosepurchase", [], "purchases (no amount column)"),
    ("projectscope", ["contract_amount"], "scopes / bifurcation (abs amount; effect depends on amount_mode)"),
    ("projectadditionalwork", ["amount"], "extra (+) / reduced (-) work"),
    ("projectdiscount", ["amount"], "discounts"),
    ("partnershare", [], "partner % per project (no amount column)"),
    ("stafftransaction", ["amount"], "staff / bank note / cash note rows (project_id is optional)"),
    ("task", [], "tasks (project_id is optional)"),
    ("partnerprojectshare", ["amount"], "legacy DB-only table"),
    ("vendorprojectcontract", ["contract_amount", "amount"], "legacy DB-only table"),
]

TEXT_TYPES = {"text", "character varying", "character", "json", "jsonb"}
DATE_CANDIDATES = [
    "payment_date", "transaction_date", "date", "repayment_date", "given_date",
    "inquiry_date", "due_at", "work_date", "created_at",
]
AMOUNT_CANDIDATES = ["amount", "contract_amount"]
SKIP_TABLES = {"alembic_version"}
SKIP_COLUMN_RE = re.compile(r"password|hash|token|secret", re.I)
SIGN = {"ADVANCE": 1, "SALARY": 1, "PROFIT_SHARE": 1, "EXPENSE": -1, "SETTLEMENT": -1}


# ----------------------------------------------------------------------------
# small helpers
# ----------------------------------------------------------------------------
def f(x) -> float:
    try:
        return float(x or 0)
    except Exception:
        return 0.0


def norm(s) -> str:
    return re.sub(r"\s+", " ", (s or "").strip()).lower()


def qi(name: str) -> str:
    """Quote an identifier that came from information_schema."""
    return '"' + str(name).replace('"', '""') + '"'


def inr(x) -> str:
    x = round(f(x), 2)
    neg = x < 0
    s = f"{abs(x):.2f}"
    ip, dp = s.split(".")
    if len(ip) > 3:
        last3, rest, groups = ip[-3:], ip[:-3], []
        while len(rest) > 2:
            groups.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.insert(0, rest)
        ip = ",".join(groups + [last3])
    return f"{'-' if neg else ''}\u20b9{ip}.{dp}"


def md_escape(v) -> str:
    return str(v if v is not None else "").replace("|", "\\|").replace("\n", " ")


def md_table(headers, rows, limit=None) -> list[str]:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join(["---"] * len(headers)) + "|"]
    shown = rows if limit is None else rows[:limit]
    for r in shown:
        out.append("| " + " | ".join(md_escape(c) for c in r) + " |")
    if limit is not None and len(rows) > limit:
        out.append(f"| _{len(rows) - limit} more rows - see CSV_ |" + " |" * (len(headers) - 1))
    return out


def write_csv(path: Path, headers, rows) -> None:
    with path.open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh)
        w.writerow(headers)
        w.writerows(rows)


def inside_git_repo(p: Path) -> bool:
    p = p.resolve()
    if p == REPO_ROOT or REPO_ROOT in p.parents:
        return True
    for d in (p, *p.parents):
        if (d / ".git").exists():
            return True
    return False


# ----------------------------------------------------------------------------
# main
# ----------------------------------------------------------------------------
def main() -> int:
    ap = argparse.ArgumentParser(description="Read-only hide-projects impact report (aemje_prod_copy only).")
    ap.add_argument("--ids", default="", help="comma-separated project ids to hide (replaces the COMPLETED default)")
    ap.add_argument("--years", default="2025,2026", help="dashboard years (default 2025,2026)")
    ap.add_argument("--out-base", default=str(DEFAULT_OUT_BASE), help="parent folder for the report folder")
    args = ap.parse_args()

    raw = (os.environ.get("DATABASE_URL") or "").strip().strip('"').strip("'")
    if not raw:
        print("Refusing: DATABASE_URL is not set in the environment")
        return 1
    try:
        url = make_url(raw)
    except Exception:
        print("Refusing: DATABASE_URL is not a valid URL")
        return 1
    if url.database != REQUIRED_DB:
        print(f"Refusing: only runs on {REQUIRED_DB}")
        return 1
    if url.drivername in ("postgresql", "postgres", "postgresql+psycopg2"):
        url = url.set(drivername="postgresql+asyncpg")

    try:
        years = [int(y) for y in args.years.split(",") if y.strip()]
    except ValueError:
        print("Refusing: --years must be comma-separated integers")
        return 1

    out_base = Path(args.out_base)
    if inside_git_repo(out_base):
        print("Refusing: output folder is inside a git repository")
        return 1
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    out_dir = out_base / f"hide_impact_{stamp}"
    if inside_git_repo(out_dir):
        print("Refusing: output folder is inside a git repository")
        return 1

    ids = {i.strip() for i in args.ids.split(",") if i.strip()}
    rc = asyncio.run(build(url, ids, years, out_dir))
    if rc == 0:
        print(str(out_dir))
    return rc


async def build(url, id_filter: set, years: list, out_dir: Path) -> int:
    engine = create_async_engine(
        url,
        connect_args={
            "server_settings": {
                "default_transaction_read_only": "on",
                "statement_timeout": "180000",
                "application_name": "hide_impact_report",
            }
        },
    )
    try:
        async with engine.connect() as conn:
            conn = await conn.execution_options(isolation_level="REPEATABLE READ")

            async def q(sql: str, **params):
                res = await conn.execute(text(sql), params)
                return [dict(r) for r in res.mappings().all()]

            # ---------------------------------------------------------- schema
            cols: dict[str, dict[str, str]] = defaultdict(dict)
            for r in await q(
                "select table_name, column_name, data_type from information_schema.columns "
                "where table_schema='public' order by table_name, ordinal_position"
            ):
                cols[r["table_name"]][r["column_name"]] = r["data_type"]
            tables = {
                r["table_name"]
                for r in await q(
                    "select table_name from information_schema.tables "
                    "where table_schema='public' and table_type='BASE TABLE'"
                )
            }

            # -------------------------------------------------------- projects
            projects = await q(
                "select id::text as id, name, client_name, status::text as status, "
                "contract_amount, created_at::text as created_at from project order by created_at"
            )
            by_id = {p["id"]: p for p in projects}
            if id_filter:
                unknown = sorted(id_filter - set(by_id))
                if unknown:
                    print(f"Refusing: {len(unknown)} unknown project id(s) in --ids")
                    return 1
                hidden_ids = set(id_filter)
                selection_desc = f"explicit --ids ({len(hidden_ids)} project(s))"
            else:
                hidden_ids = {p["id"] for p in projects if (p["status"] or "").upper() == "COMPLETED"}
                selection_desc = "status = COMPLETED"
            if not hidden_ids:
                print("Nothing to report: no projects selected")
                return 1
            hidden = [p for p in projects if p["id"] in hidden_ids]
            remaining = [p for p in projects if p["id"] not in hidden_ids]

            # ------------------------------------------- linked table totals
            stats: dict[str, dict[str, tuple[int, float]]] = {}
            amount_col_used: dict[str, str | None] = {}
            unlinked: dict[str, tuple[int, float]] = {}
            missing_tables = []
            for t, amt_cands, _note in LINKED_TABLES:
                if t not in tables or "project_id" not in cols[t]:
                    missing_tables.append(t)
                    continue
                amt = next((c for c in amt_cands if c in cols[t]), None)
                amount_col_used[t] = amt
                sum_expr = f"coalesce(sum({qi(amt)}),0)" if amt else "0"
                rows = await q(
                    f"select project_id::text as pid, count(*) as c, {sum_expr} as s "
                    f"from {qi(t)} where project_id is not null group by project_id"
                )
                stats[t] = {r["pid"]: (int(r["c"]), f(r["s"])) for r in rows}
                un = await q(f"select count(*) as c, {sum_expr} as s from {qi(t)} where project_id is null")
                unlinked[t] = (int(un[0]["c"]), f(un[0]["s"]))

            def split(t):
                hc = hs = rc = rs = 0
                for pid, (c, s) in stats.get(t, {}).items():
                    if pid in hidden_ids:
                        hc += c
                        hs += s
                    else:
                        rc += c
                        rs += s
                return hc, hs, rc, rs

            # ------------------------------------------------ per-project money
            def per_project(t):
                return {pid: v for pid, v in stats.get(t, {}).items()}

            received = per_project("customerpayment")
            vendor_paid = per_project("vendorpayment")
            staff_linked = per_project("stafftransaction")
            loose_paid = per_project("looseexpense")
            addl = per_project("projectadditionalwork")
            disc = per_project("projectdiscount")

            scope_adj: dict[str, float] = defaultdict(float)
            if "projectscope" in tables:
                mode_sel = "amount_mode" if "amount_mode" in cols["projectscope"] else "null"
                for r in await q(
                    f"select project_id::text as pid, contract_amount, {mode_sel} as mode from projectscope"
                ):
                    mode = (r["mode"] or "text").strip().lower()
                    amt = abs(f(r["contract_amount"]))
                    if mode == "add":
                        scope_adj[r["pid"]] += amt
                    elif mode == "deduct":
                        scope_adj[r["pid"]] -= amt

            def revised(p):
                pid = p["id"]
                return f(p["contract_amount"]) + addl.get(pid, (0, 0.0))[1] - disc.get(pid, (0, 0.0))[1] + scope_adj.get(pid, 0.0)

            # ===================================================== section 1
            status_counts: dict[str, list[int]] = defaultdict(lambda: [0, 0])
            for p in projects:
                st = (p["status"] or "").upper() or "(none)"
                status_counts[st][0 if p["id"] in hidden_ids else 1] += 1

            # ===================================================== section 3
            cp_y = await q(
                "select project_id::text as pid, extract(year from payment_date)::int as y, "
                "coalesce(sum(amount),0) as s from customerpayment group by 1,2"
            )
            vp_y = await q(
                "select project_id::text as pid, extract(year from payment_date)::int as y, "
                "coalesce(sum(amount),0) as s from vendorpayment group by 1,2"
            )
            se_y = await q(
                "select project_id::text as pid, extract(year from transaction_date)::int as y, "
                "coalesce(sum(amount),0) as s from stafftransaction "
                "where upper(transaction_type::text)='EXPENSE' group by 1,2"
            )
            ge_y = await q(
                "select extract(year from date)::int as y, coalesce(sum(amount),0) as s "
                "from generalexpense group by 1"
            )
            inq = []
            if "inquiry" in tables and "inquiry_date" in cols["inquiry"]:
                inq = await q(
                    "select extract(year from inquiry_date)::int as y, upper(status::text) as st, count(*) as c "
                    "from inquiry group by 1,2"
                )

            def dash(year, hide: set):
                ok = (lambda y: True) if year is None else (lambda y: y == year)
                rev = sum(f(r["s"]) for r in cp_y if ok(r["y"]) and r["pid"] not in hide)
                vend = sum(f(r["s"]) for r in vp_y if ok(r["y"]) and r["pid"] not in hide)
                staff = sum(f(r["s"]) for r in se_y if ok(r["y"]) and r["pid"] not in hide)
                gen = sum(f(r["s"]) for r in ge_y if ok(r["y"]))
                proj_exp = vend + staff
                total_i = sum(int(r["c"]) for r in inq if ok(r["y"]))
                conv_i = sum(int(r["c"]) for r in inq if ok(r["y"]) and r["st"] == "CONVERTED")
                return {
                    "total_revenue": rev,
                    "total_vendor_payments (vendor + staff EXPENSE)": proj_exp,
                    "  of which vendor payments": vend,
                    "  of which staff EXPENSE rows": staff,
                    "total_general_expenses": gen,
                    "total_profit": rev - proj_exp - gen,
                    "total_projects": len([p for p in projects if p["id"] not in hide]),
                    "active_projects": len([p for p in projects if p["id"] not in hide and (p["status"] or "").upper() == "ACTIVE"]),
                    "total_inquiries (not project-linked)": total_i,
                    "converted_leads (not project-linked)": conv_i,
                }

            dash_years = years + [None]
            dash_rows = []
            for y in dash_years:
                before = dash(y, set())
                after = dash(y, hidden_ids)
                label = str(y) if y is not None else "all years"
                for k in before:
                    dash_rows.append([label, k, round(before[k], 2), round(after[k], 2), round(after[k] - before[k], 2)])

            # ===================================================== section 4
            vendors = await q("select id::text as id, name from vendor order by name")
            vpay = await q(
                "select vendor_id::text as vid, project_id::text as pid, count(*) as c, "
                "coalesce(sum(amount),0) as s from vendorpayment group by 1,2"
            )
            vcon = await q(
                "select vendor_id::text as vid, project_id::text as pid, count(*) as c, "
                "coalesce(sum(contract_amount),0) as s from vendorcontract group by 1,2"
            ) if "vendorcontract" in tables else []
            vend_rows = []
            for v in vendors:
                vid = v["id"]
                pay_h = sum(f(r["s"]) for r in vpay if r["vid"] == vid and r["pid"] in hidden_ids)
                pay_r = sum(f(r["s"]) for r in vpay if r["vid"] == vid and r["pid"] not in hidden_ids)
                con_h = sum(f(r["s"]) for r in vcon if r["vid"] == vid and r["pid"] in hidden_ids)
                con_r = sum(f(r["s"]) for r in vcon if r["vid"] == vid and r["pid"] not in hidden_ids)
                n_h = sum(int(r["c"]) for r in vpay + vcon if r["vid"] == vid and r["pid"] in hidden_ids)
                n_r = sum(int(r["c"]) for r in vpay + vcon if r["vid"] == vid and r["pid"] not in hidden_ids)
                bal_now = (con_h + con_r) - (pay_h + pay_r)
                bal_after = con_r - pay_r
                vend_rows.append({
                    "vendor_id": vid, "vendor": v["name"],
                    "contract_now": con_h + con_r, "paid_now": pay_h + pay_r, "balance_now": bal_now,
                    "contract_after": con_r, "paid_after": pay_r, "balance_after": bal_after,
                    "difference": bal_after - bal_now,
                    "entries_hidden": n_h, "entries_active": n_r,
                    "both": "YES" if (n_h and n_r) else "",
                    "hidden_only": "YES" if (n_h and not n_r) else "",
                })

            loose_v = await q(
                "select vendor_name, project_id::text as pid, count(*) as c, coalesce(sum(amount),0) as s "
                "from looseexpense group by 1,2"
            )
            lv: dict[str, dict] = {}
            for r in loose_v:
                key = norm(r["vendor_name"])
                d = lv.setdefault(key, {"name": r["vendor_name"], "h_c": 0, "h_s": 0.0, "r_c": 0, "r_s": 0.0})
                if r["pid"] in hidden_ids:
                    d["h_c"] += int(r["c"]); d["h_s"] += f(r["s"])
                else:
                    d["r_c"] += int(r["c"]); d["r_s"] += f(r["s"])

            # ===================================================== section 5
            customers = await q("select id::text as id, name from customer") if "customer" in tables else []
            cust_by_name = {norm(c["name"]): c for c in customers}
            clients: dict[str, dict] = {}
            for p in projects:
                key = norm(p["client_name"])
                d = clients.setdefault(key, {
                    "name": p["client_name"], "h_n": 0, "r_n": 0,
                    "h_rev": 0.0, "r_rev": 0.0, "h_rec": 0.0, "r_rec": 0.0,
                    "h_out": 0.0, "r_out": 0.0, "h_raw": 0.0, "r_raw": 0.0,
                })
                rev = revised(p)
                rec = received.get(p["id"], (0, 0.0))[1]
                side = "h" if p["id"] in hidden_ids else "r"
                d[f"{side}_n"] += 1
                d[f"{side}_rev"] += rev
                d[f"{side}_rec"] += rec
                d[f"{side}_raw"] += rev - rec
                d[f"{side}_out"] += max(0.0, rev - rec)
            client_rows = []
            for key, d in sorted(clients.items(), key=lambda kv: -(kv[1]["h_out"])):
                c = cust_by_name.get(key)
                client_rows.append({
                    "client": d["name"], "in_customer_master": "YES" if c else "",
                    "projects_now": d["h_n"] + d["r_n"], "projects_after": d["r_n"],
                    "revised_contract_now": d["h_rev"] + d["r_rev"], "revised_contract_after": d["r_rev"],
                    "received_now": d["h_rec"] + d["r_rec"], "received_after": d["r_rec"],
                    "outstanding_now": d["h_out"] + d["r_out"], "outstanding_after": d["r_out"],
                    "outstanding_diff": d["r_out"] - (d["h_out"] + d["r_out"]),
                    "net_balance_now": d["h_raw"] + d["r_raw"], "net_balance_after": d["r_raw"],
                    "both": "YES" if (d["h_n"] and d["r_n"]) else "",
                    "hidden_only": "YES" if (d["h_n"] and not d["r_n"]) else "",
                })

            # ===================================================== section 6
            st_rows = await q(
                "select t.id::text as id, t.transaction_date::text as d, upper(t.transaction_type::text) as tt, "
                "t.amount, t.ledger_type, t.staff_id::text as staff_id, s.name as staff_name, "
                "t.person_name, t.project_id::text as pid "
                "from stafftransaction t left join staff s on s.id = t.staff_id "
                "where t.project_id is not null order by t.transaction_date"
            )
            st_hidden = [r for r in st_rows if r["pid"] in hidden_ids]
            st_ctx = await q(
                "select coalesce(ledger_type,'(none)') as lt, count(*) as c, "
                "count(project_id) as with_project from stafftransaction group by 1 order by 1"
            )
            st_all = await q(
                "select staff_id::text as staff_id, coalesce(ledger_type,'') as lt, person_name, "
                "upper(transaction_type::text) as tt, project_id::text as pid, "
                "coalesce(sum(amount),0) as s, count(*) as c from stafftransaction group by 1,2,3,4,5"
            )
            bal_now: dict[tuple, float] = defaultdict(float)
            bal_after: dict[tuple, float] = defaultdict(float)
            hit_keys: set[tuple] = set()
            for r in st_all:
                sign = SIGN.get(r["tt"], 0)
                keys = []
                if r["staff_id"]:
                    keys.append(("staff", r["staff_id"], ""))
                if r["person_name"]:
                    keys.append(("person (ledger-persons)", r["lt"], r["person_name"]))
                for k in keys:
                    bal_now[k] += sign * f(r["s"])
                    if r["pid"] in hidden_ids:
                        hit_keys.add(k)
                    else:
                        bal_after[k] += sign * f(r["s"])
            staff_names = {r["id"]: r["name"] for r in await q("select id::text as id, name from staff")}
            bal_rows = []
            for k in sorted(hit_keys, key=lambda x: (x[0], str(x[1]), str(x[2]))):
                label = staff_names.get(k[1], k[1]) if k[0] == "staff" else f"{k[2]} [{k[1]}]"
                bal_rows.append([k[0], label, round(bal_now[k], 2), round(bal_after[k], 2), round(bal_after[k] - bal_now[k], 2)])

            # ===================================================== section 8
            task_rows = []
            hidden_task_ids: set[str] = set()
            hidden_task_codes: set[str] = set()
            child_counts: dict[str, int] = {}
            notif_for_hidden_tasks = 0
            if "task" in tables:
                task_rows = await q(
                    'select t.id::text as id, t.code, t.title, t.project_id::text as pid, '
                    't.due_at::text as due, t.created_at::text as created, '
                    "to_jsonb(ts)->>'name' as status_name, u.full_name as assignee "
                    'from task t left join taskstatus ts on ts.id = t.status_id '
                    'left join "user" u on u.id = t.assignee_id '
                    "where t.project_id is not null order by t.created_at"
                )
                task_rows = [r for r in task_rows if r["pid"] in hidden_ids]
                hidden_task_ids = {r["id"] for r in task_rows}
                hidden_task_codes = {r["code"] for r in task_rows if r["code"]}
                for child in ("taskchecklistitem", "taskattachment", "taskactivity", "taskreminder"):
                    if child in tables and hidden_task_ids:
                        rows = await q(f"select task_id::text as tid from {qi(child)}")
                        child_counts[child] = sum(1 for r in rows if r["tid"] in hidden_task_ids)
                    else:
                        child_counts[child] = 0
                if "notification" in tables and (hidden_task_ids or hidden_task_codes):
                    rows = await q("select link_type, link_id from notification")
                    notif_for_hidden_tasks = sum(
                        1 for r in rows
                        if (r["link_type"] or "") == "task" and (r["link_id"] in hidden_task_ids or r["link_id"] in hidden_task_codes)
                    )

            # ===================================================== section 7
            hidden_names = {}
            for p in hidden:
                n = norm(p["name"])
                if n:
                    hidden_names.setdefault(n, p)
            remaining_norm = {norm(p["name"]) for p in remaining if p["name"]}
            collisions = sorted(n for n in hidden_names if n in remaining_norm)
            short_names = sorted(n for n in hidden_names if len(n) < 4)
            contains_map = {
                hn: [rn for rn in remaining_norm if rn != hn and re.search(r"(?<!\w)" + re.escape(hn) + r"(?!\w)", rn)]
                for hn in hidden_names
            }

            def name_pattern(n: str) -> str:
                return r"\s+".join(re.escape(w) for w in n.split(" "))

            if hidden_names:
                name_re = re.compile(
                    r"(?<!\w)(" + "|".join(name_pattern(n) for n in sorted(hidden_names, key=len, reverse=True)) + r")(?!\w)",
                    re.I,
                )
            else:
                name_re = re.compile(r"(?!x)x")  # never matches
            code_re = None
            if hidden_task_codes:
                code_re = re.compile(
                    r"(?<![\w-])(" + "|".join(re.escape(c) for c in sorted(hidden_task_codes, key=len, reverse=True)) + r")(?![\w-])",
                    re.I,
                )
            remaining_res = {
                rn: re.compile(r"(?<!\w)" + name_pattern(rn) + r"(?!\w)", re.I)
                for rn in {x for lst in contains_map.values() for x in lst}
            }

            mention_rows = []
            scanned = {}
            for t in sorted(tables):
                if t in SKIP_TABLES:
                    continue
                tcols = cols[t]
                text_cols = [
                    c for c, dt in tcols.items()
                    if dt in TEXT_TYPES and not SKIP_COLUMN_RE.search(c)
                ]
                if not text_cols:
                    continue
                id_expr = f"{qi('id')}::text" if "id" in tcols else "ctid::text"
                date_col = next((c for c in DATE_CANDIDATES if c in tcols), None)
                amt_col = next((c for c in AMOUNT_CANDIDATES if c in tcols), None)
                sel = [f"{id_expr} as _id"]
                sel.append(f"{qi(date_col)}::text as _date" if date_col else "null as _date")
                sel.append(f"{qi(amt_col)}::text as _amt" if amt_col else "null as _amt")
                sel.append(f"{qi('project_id')}::text as _pid" if "project_id" in tcols else "null as _pid")
                sel.append(f"{qi('task_id')}::text as _tid" if "task_id" in tcols else "null as _tid")
                if t == "notification":
                    sel.append("link_type as _ltype")
                    sel.append("link_id as _lid")
                for i, c in enumerate(text_cols):
                    sel.append(f"{qi(c)}::text as c{i}")
                rows = await q(f"select {', '.join(sel)} from {qi(t)}")
                scanned[t] = len(rows)
                for r in rows:
                    if t == "project" and r["_id"] in hidden_ids:
                        continue  # the hidden project's own record
                    matched: set[str] = set()
                    hit_cols: list[str] = []
                    ambiguous: set[str] = set()
                    for i, c in enumerate(text_cols):
                        v = r.get(f"c{i}")
                        if not v:
                            continue
                        col_hit = False
                        for m in name_re.finditer(v):
                            w = norm(m.group(0))
                            matched.add(f"name:{w}")
                            col_hit = True
                            for rn in contains_map.get(w, []):
                                if remaining_res[rn].search(v):
                                    ambiguous.add(rn)
                        if code_re is not None:
                            for m in code_re.finditer(v):
                                matched.add(f"task_code:{m.group(0).upper()}")
                                col_hit = True
                        if col_hit:
                            hit_cols.append(c)
                    if not matched:
                        continue
                    if r["_pid"] and r["_pid"] in hidden_ids:
                        link = "hidden project row"
                    elif r["_tid"] and r["_tid"] in hidden_task_ids:
                        link = "hidden task child"
                    elif t == "notification" and (r.get("_ltype") == "task") and (
                        r.get("_lid") in hidden_task_ids or r.get("_lid") in hidden_task_codes
                    ):
                        link = "hidden task notification"
                    elif t == "task" and r["_id"] in hidden_task_ids:
                        link = "hidden project row"
                    elif r["_pid"]:
                        link = "other project row"
                    else:
                        link = "NO PROJECT LINK"
                    mention_rows.append({
                        "table": t, "row_id": r["_id"], "date": r["_date"] or "", "amount": r["_amt"] or "",
                        "columns": ", ".join(hit_cols), "matched": "; ".join(sorted(matched)),
                        "link": link,
                        "ambiguous_with_remaining": "; ".join(sorted(ambiguous)),
                    })

            # =================================================== write files
            out_dir.mkdir(parents=True, exist_ok=False)

            write_csv(
                out_dir / "01_hidden_projects.csv",
                ["project_id", "name", "client_name", "status", "contract_amount", "revised_contract", "received",
                 "vendor_paid", "loose_paid", "staff_linked", "created_at"],
                [[p["id"], p["name"], p["client_name"], p["status"], round(f(p["contract_amount"]), 2),
                  round(revised(p), 2), round(received.get(p["id"], (0, 0))[1], 2),
                  round(vendor_paid.get(p["id"], (0, 0))[1], 2), round(loose_paid.get(p["id"], (0, 0))[1], 2),
                  round(staff_linked.get(p["id"], (0, 0))[1], 2), p["created_at"]] for p in hidden],
            )
            write_csv(
                out_dir / "01b_status_summary.csv",
                ["status", "hidden", "remaining", "total"],
                [[k, v[0], v[1], v[0] + v[1]] for k, v in sorted(status_counts.items())],
            )

            t2_rows = []
            for t, _c, note in LINKED_TABLES:
                if t not in stats:
                    t2_rows.append([t, "project_id", "", "", "", "", "", "", "table or column not present in DB"])
                    continue
                hc, hs, rc, rs = split(t)
                t2_rows.append([t, "project_id", hc, round(hs, 2), rc, round(rs, 2), hc + rc, round(hs + rs, 2),
                                note + ("" if amount_col_used[t] else "; no amount column")])
            write_csv(
                out_dir / "02_linked_tables.csv",
                ["table", "project_column", "rows_hidden", "amount_hidden", "rows_remaining", "amount_remaining",
                 "rows_total", "amount_total", "note"],
                t2_rows,
            )
            bd_headers = ["project_id", "name", "client_name", "status"]
            for t, _c, _n in LINKED_TABLES:
                if t in stats:
                    bd_headers += [f"{t}_rows", f"{t}_amount"]
            bd_rows = []
            for p in hidden:
                row = [p["id"], p["name"], p["client_name"], p["status"]]
                for t, _c, _n in LINKED_TABLES:
                    if t in stats:
                        c, s = stats[t].get(p["id"], (0, 0.0))
                        row += [c, round(s, 2)]
                bd_rows.append(row)
            write_csv(out_dir / "02b_hidden_project_breakdown.csv", bd_headers, bd_rows)

            write_csv(out_dir / "03_dashboard.csv", ["year", "metric", "before", "after", "difference"], dash_rows)

            vh = ["vendor_id", "vendor", "contract_now", "paid_now", "balance_now", "contract_after", "paid_after",
                  "balance_after", "difference", "entries_on_hidden", "entries_on_active", "BOTH_hidden_and_active",
                  "hidden_only"]
            vkeys = ["vendor_id", "vendor", "contract_now", "paid_now", "balance_now", "contract_after", "paid_after",
                     "balance_after", "difference", "entries_hidden", "entries_active", "both", "hidden_only"]
            write_csv(
                out_dir / "04_vendor_balances.csv", vh,
                [[(round(r[k], 2) if isinstance(r[k], float) else r[k]) for k in vkeys] for r in vend_rows],
            )
            lv_rows = []
            for key, d in sorted(lv.items(), key=lambda kv: -kv[1]["h_s"]):
                lv_rows.append([d["name"], d["h_c"], round(d["h_s"], 2), d["r_c"], round(d["r_s"], 2),
                                round(d["h_s"] + d["r_s"], 2), round(d["r_s"], 2),
                                "YES" if (d["h_c"] and d["r_c"]) else "",
                                "YES" if (d["h_c"] and not d["r_c"]) else ""])
            write_csv(
                out_dir / "04b_loose_expenses_by_vendor_name.csv",
                ["vendor_name_text", "rows_hidden", "amount_hidden", "rows_remaining", "amount_remaining",
                 "total_now", "total_after", "BOTH", "hidden_only"],
                lv_rows,
            )

            ckeys = ["client", "in_customer_master", "projects_now", "projects_after", "revised_contract_now",
                     "revised_contract_after", "received_now", "received_after", "outstanding_now",
                     "outstanding_after", "outstanding_diff", "net_balance_now", "net_balance_after", "both",
                     "hidden_only"]
            write_csv(
                out_dir / "05_client_balances.csv", ckeys,
                [[(round(r[k], 2) if isinstance(r[k], float) else r[k]) for k in ckeys] for r in client_rows],
            )

            write_csv(
                out_dir / "06_staff_rows_on_hidden_projects.csv",
                ["id", "date", "type", "amount", "ledger_type", "staff_id", "staff_name", "person_name", "project_id"],
                [[r["id"], r["d"], r["tt"], round(f(r["amount"]), 2), r["ledger_type"], r["staff_id"],
                  r["staff_name"], r["person_name"], r["pid"]] for r in st_hidden],
            )
            write_csv(
                out_dir / "06b_ledger_balance_impact.csv",
                ["ledger_key_kind", "who", "balance_now", "balance_after", "difference"],
                bal_rows,
            )

            write_csv(
                out_dir / "07_text_mentions.csv",
                ["table", "row_id", "date", "amount", "columns", "matched_words", "link", "ambiguous_with_remaining_project"],
                [[m["table"], m["row_id"], m["date"], m["amount"], m["columns"], m["matched"], m["link"],
                  m["ambiguous_with_remaining"]] for m in mention_rows],
            )

            write_csv(
                out_dir / "08_hidden_tasks.csv",
                ["task_id", "code", "title", "project_id", "project_name", "status", "assignee", "due_at", "created_at"],
                [[r["id"], r["code"], r["title"], r["pid"], by_id[r["pid"]]["name"], r["status_name"], r["assignee"],
                  r["due"], r["created"]] for r in task_rows],
            )

            # ----------------------------------------------------- markdown
            md: list[str] = []
            md.append("# Hide-projects impact report")
            md.append("")
            md.append(f"- Generated: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
            md.append(f"- Database: `{REQUIRED_DB}` (read-only snapshot)")
            md.append(f"- Selection: **{selection_desc}** -> {len(hidden)} hidden, {len(remaining)} remaining")
            md.append("- Mode: nothing was changed. Amounts in INR. \"after\" = with the hidden projects' linked rows removed.")
            md.append("")

            md.append("## 1. Summary - hidden vs remaining")
            md.append("")
            md += md_table(
                ["Status", "Hidden", "Remaining", "Total"],
                [[k, v[0], v[1], v[0] + v[1]] for k, v in sorted(status_counts.items())]
                + [["**Total**", len(hidden), len(remaining), len(projects)]],
            )
            md.append("")
            md.append(f"Hidden projects ({len(hidden)}), first 40 (full list: `01_hidden_projects.csv`):")
            md.append("")
            md += md_table(
                ["Name", "Client", "Status", "Contract", "Received", "Vendor paid"],
                [[p["name"], p["client_name"], p["status"], inr(p["contract_amount"]),
                  inr(received.get(p["id"], (0, 0))[1]), inr(vendor_paid.get(p["id"], (0, 0))[1])] for p in hidden],
                limit=40,
            )
            md.append("")

            md.append("## 2. Every project-linked table: hidden vs remaining")
            md.append("")
            md += md_table(
                ["Table", "Rows hidden", "Amount hidden", "Rows remaining", "Amount remaining", "Rows total", "Amount total", "Note"],
                [[r[0], r[2], inr(r[3]) if r[3] != "" else "", r[4], inr(r[5]) if r[5] != "" else "", r[6],
                  inr(r[7]) if r[7] != "" else "", r[8]] for r in t2_rows],
            )
            md.append("")
            extra = [
                f"`{t}`: {unlinked[t][0]} row(s) have no project" for t in ("stafftransaction", "task") if t in unlinked
            ]
            if extra:
                md.append("Rows with an empty project link (stay visible in any case): " + "; ".join(extra) + ".")
                md.append("")
            if missing_tables:
                md.append("Not present in this database (or no project_id column): " + ", ".join(f"`{t}`" for t in missing_tables) + ".")
                md.append("")
            md.append("Per-project breakdown: `02b_hidden_project_breakdown.csv`.")
            md.append("")

            md.append("## 3. Dashboard figures before vs after (replicates `GET /analytics/dashboard`)")
            md.append("")
            md.append(
                "Replicated exactly: revenue = all customer payments; \"vendor payments\" card = vendor payments + all staff "
                "EXPENSE rows; general expenses = all general expenses (no project link); profit = revenue - that - general; "
                "project counts are not year-filtered. Year filter is on the payment / transaction / expense date."
            )
            md.append("")
            for y in dash_years:
                label = str(y) if y is not None else "all years"
                md.append(f"**{label}**")
                md.append("")
                money_keys = {"total_revenue", "total_vendor_payments (vendor + staff EXPENSE)", "  of which vendor payments",
                              "  of which staff EXPENSE rows", "total_general_expenses", "total_profit"}
                md += md_table(
                    ["Metric", "Before", "After", "Difference"],
                    [[r[1].strip(), inr(r[2]) if r[1] in money_keys else int(r[2]),
                      inr(r[3]) if r[1] in money_keys else int(r[3]),
                      inr(r[4]) if r[1] in money_keys else int(r[4])] for r in dash_rows if r[0] == label],
                )
                md.append("")

            md.append("## 4. Agency / vendor balances")
            md.append("")
            md.append(
                "Balance = contract amount - paid (the same `remaining` the project ledger shows per vendor, summed over projects). "
                "A negative balance means paid beyond contract or paid with no contract recorded. "
                "Table shows vendors that have any entry on a hidden project; all vendors are in `04_vendor_balances.csv`."
            )
            md.append("")
            touched = sorted([r for r in vend_rows if r["entries_hidden"]], key=lambda r: -abs(r["difference"]))
            both = [r for r in vend_rows if r["both"]]
            hidden_only = [r for r in vend_rows if r["hidden_only"]]
            md.append(
                f"{len(vend_rows)} vendors total; **{len(touched)}** have entries on hidden projects; "
                f"**{len(both)}** have entries on BOTH hidden and active projects (flagged); "
                f"{len(hidden_only)} appear only on hidden projects."
            )
            md.append("")
            md += md_table(
                ["Vendor", "Balance now", "Balance after", "Difference", "Paid now", "Paid after", "Hidden entries", "Active entries", "BOTH"],
                [[r["vendor"], inr(r["balance_now"]), inr(r["balance_after"]), inr(r["difference"]), inr(r["paid_now"]),
                  inr(r["paid_after"]), r["entries_hidden"], r["entries_active"], r["both"]] for r in touched],
                limit=60,
            )
            md.append("")
            md.append("Loose agency expenses are keyed by free-text `vendor_name`, not the vendor table; see `04b_loose_expenses_by_vendor_name.csv`:")
            md.append("")
            lv_touched = [r for r in lv_rows if r[1]]
            md += md_table(
                ["Vendor name (text)", "Rows hidden", "Amount hidden", "Rows remaining", "Amount remaining", "BOTH"],
                [[r[0], r[1], inr(r[2]), r[3], inr(r[4]), r[7]] for r in lv_touched],
                limit=40,
            )
            md.append("")

            md.append("## 5. Client / customer balances")
            md.append("")
            md.append(
                "The `customer` table holds no balance. The only running client balance is derived per client name from projects: "
                "revised contract (contract + extra work - discounts + add/deduct scopes) minus client payments received; "
                "outstanding is summed per project as max(0, revised - received), as in `/analytics/project`. "
                "A client is matched to the customer master by name only."
            )
            md.append("")
            ctouched = [r for r in client_rows if r["projects_now"] != r["projects_after"]]
            md.append(
                f"{len(client_rows)} distinct client names; **{len(ctouched)}** have a hidden project; "
                f"**{len([r for r in client_rows if r['both']])}** have BOTH hidden and active projects; "
                f"{len([r for r in client_rows if r['hidden_only']])} only hidden."
            )
            md.append("")
            md += md_table(
                ["Client", "In customer master", "Projects now", "Projects after", "Outstanding now", "Outstanding after", "Diff", "Received now", "Received after", "BOTH"],
                [[r["client"], r["in_customer_master"], r["projects_now"], r["projects_after"], inr(r["outstanding_now"]),
                  inr(r["outstanding_after"]), inr(r["outstanding_diff"]), inr(r["received_now"]), inr(r["received_after"]), r["both"]]
                 for r in ctouched],
                limit=60,
            )
            md.append("")
            master_only_hidden = [r["client"] for r in client_rows if r["hidden_only"] and r["in_customer_master"]]
            if master_only_hidden:
                md.append("Customer-master records whose projects are ALL hidden: " + ", ".join(master_only_hidden) + ".")
                md.append("")

            md.append("## 6. Staff / bank note / cash note ledgers")
            md.append("")
            md += md_table(
                ["Ledger type", "Rows total", "Rows with a project"],
                [[r["lt"], r["c"], r["with_project"]] for r in st_ctx],
            )
            md.append("")
            md.append(f"**Staff-transaction rows linked to hidden projects: {len(st_hidden)}**")
            md.append("")
            if st_hidden:
                md += md_table(
                    ["Date", "Type", "Amount", "Ledger", "Staff", "Person", "Project"],
                    [[(r["d"] or "")[:10], r["tt"], inr(r["amount"]), r["ledger_type"], r["staff_name"] or "",
                      r["person_name"] or "", by_id[r["pid"]]["name"]] for r in st_hidden],
                    limit=80,
                )
                md.append("")
                md.append("Balance impact on the affected people / staff (`06b_ledger_balance_impact.csv`):")
                md.append("")
                md += md_table(
                    ["Kind", "Who", "Balance now", "Balance after", "Difference"],
                    [[r[0], r[1], inr(r[2]), inr(r[3]), inr(r[4])] for r in bal_rows],
                    limit=60,
                )
            else:
                md.append("Confirmed: 0 rows. No bank/cash/staff ledger balance changes when these projects are hidden.")
            md.append("")

            md.append("## 7. Free-text mentions of a hidden project name / task code")
            md.append("")
            md.append(
                "Every text-like column of every table in the database was scanned (password/hash/token columns skipped). "
                "A hit is a hidden project's name as a whole word, case-insensitive (spaces flexible)"
                + (", or the code of a task linked to a hidden project" if hidden_task_codes else "")
                + ". Projects have no separate code column. Matching words only are listed, not the full text."
            )
            md.append("")
            if collisions:
                md.append(f"**Warning - name collisions:** {len(collisions)} hidden project name(s) are identical to a remaining project's name, so mentions of them cannot be told apart: " + ", ".join(f"`{c}`" for c in collisions) + ".")
                md.append("")
            if short_names:
                md.append(f"**Warning - very short names (<4 chars), likely noisy:** " + ", ".join(f"`{c}`" for c in short_names) + ".")
                md.append("")
            per_table: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
            for m in mention_rows:
                per_table[m["table"]][m["link"]] += 1
            md.append(f"Tables scanned: {len(scanned)}; rows scanned: {sum(scanned.values())}; rows with a hit: **{len(mention_rows)}**.")
            md.append("")
            if per_table:
                links = ["hidden project row", "hidden task child", "hidden task notification", "other project row", "NO PROJECT LINK"]
                md += md_table(
                    ["Table"] + links,
                    [[t] + [per_table[t].get(l, 0) for l in links] for t in sorted(per_table)],
                )
                md.append("")
                leaks = [m for m in mention_rows if m["link"] in ("NO PROJECT LINK", "other project row")]
                md.append(
                    f"Rows that would STILL mention a hidden project after hiding (no link to it, so no filter by link catches them): **{len(leaks)}**."
                )
                md.append("")
                md += md_table(
                    ["Table", "Row id", "Date", "Amount", "Column(s)", "Matching words", "Ambiguous with remaining project"],
                    [[m["table"], m["row_id"], (m["date"] or "")[:10], m["amount"], m["columns"], m["matched"], m["ambiguous_with_remaining"]]
                     for m in leaks],
                    limit=100,
                )
            else:
                md.append("No free-text mentions found.")
            md.append("")
            md.append("Full list including rows that are hidden anyway: `07_text_mentions.csv`.")
            md.append("")

            md.append("## 8. Tasks linked to hidden projects")
            md.append("")
            md.append(f"**{len(task_rows)}** task(s). Child rows on those tasks: "
                      + ", ".join(f"{k}={v}" for k, v in child_counts.items())
                      + f". Notifications pointing at those tasks: {notif_for_hidden_tasks}.")
            md.append("")
            if task_rows:
                md += md_table(
                    ["Code", "Title", "Project", "Status", "Assignee", "Due"],
                    [[r["code"], r["title"], by_id[r["pid"]]["name"], r["status_name"] or "", r["assignee"] or "", (r["due"] or "")[:10]]
                     for r in task_rows],
                    limit=80,
                )
                md.append("")

            md.append("## Files")
            md.append("")
            for name in sorted(p.name for p in out_dir.iterdir()):
                md.append(f"- `{name}`")
            md.append("- `hide_impact_report.md` (this file)")
            md.append("")
            (out_dir / "hide_impact_report.md").write_text("\n".join(md), encoding="utf-8")
        return 0
    finally:
        await engine.dispose()


if __name__ == "__main__":
    sys.exit(main())
