"""
One-off: move company.logo_url files into uploads/logos/ and update DB paths.

Dry-run by default. Pass --apply to write files and update rows.
Never prints database credentials.
"""
from __future__ import annotations

import argparse
import asyncio
import os
import shutil
from pathlib import Path
from urllib.parse import unquote, urlparse

from dotenv import load_dotenv
import asyncpg

ROOT = Path(__file__).resolve().parents[1]
UPLOAD_DIR = ROOT / "uploads"
ENV_PATH = ROOT / ".env"


def load_database_url() -> str:
    load_dotenv(ENV_PATH)
    url = os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL is required. Set it in backend/.env")
    return url


def parse_asyncpg_dsn(database_url: str):
    raw = database_url.replace("postgresql+asyncpg://", "postgresql://", 1)
    u = urlparse(raw)
    return {
        "user": unquote(u.username or ""),
        "password": unquote(u.password or ""),
        "host": u.hostname or "localhost",
        "port": u.port or 5432,
        "database": (u.path or "").lstrip("/").split("?")[0],
    }


def local_path_from_logo_url(logo_url: str) -> Path | None:
    raw = (logo_url or "").replace("\\", "/").strip()
    if not raw.startswith("/uploads/"):
        return None
    relative = raw[len("/uploads/") :]
    parts = [p for p in relative.split("/") if p]
    if not parts or any(p == ".." for p in parts):
        return None
    return UPLOAD_DIR.joinpath(*parts)


async def run(apply: bool) -> None:
    dsn = parse_asyncpg_dsn(load_database_url())
    conn = await asyncpg.connect(**dsn)
    try:
        rows = await conn.fetch(
            """
            SELECT id, logo_url
            FROM company
            WHERE logo_url IS NOT NULL
              AND btrim(logo_url) <> ''
              AND logo_url ILIKE '%/uploads/%'
            ORDER BY id
            """
        )
        if not rows:
            print("No company.logo_url rows with /uploads/ paths.")
            return

        logos_dir = UPLOAD_DIR / "logos"
        print(f"Found {len(rows)} logo row(s). Target folder: uploads/logos/")
        print("Mode:", "APPLY" if apply else "DRY-RUN")

        if apply:
            logos_dir.mkdir(parents=True, exist_ok=True)

        for row in rows:
            company_id = row["id"]
            old_url = row["logo_url"]
            src = local_path_from_logo_url(old_url)
            if src is None:
                print(f"[SKIP] id={company_id} invalid url shape: {old_url}")
                continue

            filename = src.name
            dest = logos_dir / filename
            new_url = f"/uploads/logos/{filename}"
            rel_parts = src.relative_to(UPLOAD_DIR).parts if str(src).startswith(str(UPLOAD_DIR)) else ()

            if old_url.rstrip("/") == new_url.rstrip("/") or (rel_parts and rel_parts[0] == "logos"):
                print(f"[OK] id={company_id} already under logos: {old_url}")
                continue

            exists = src.exists()
            print(
                f"[MOVE] id={company_id}\n"
                f"  from_url={old_url}\n"
                f"  to_url={new_url}\n"
                f"  from_file={'EXISTS' if exists else 'MISSING'} ({src.as_posix()})\n"
                f"  to_file={dest.as_posix()}"
            )

            if not apply:
                continue

            if exists:
                if dest.exists() and dest.resolve() != src.resolve():
                    print("  [WARN] destination already exists; leaving source and only updating DB")
                else:
                    shutil.move(str(src), str(dest))
                    print("  [FILE] moved")
            else:
                print("  [WARN] source file missing; updating DB path only")

            await conn.execute(
                "UPDATE company SET logo_url = $1 WHERE id = $2",
                new_url,
                company_id,
            )
            print("  [DB] updated")
    finally:
        await conn.close()


def main():
    parser = argparse.ArgumentParser(description="Move company logos into uploads/logos/")
    parser.add_argument("--apply", action="store_true", help="Perform file moves and DB updates")
    args = parser.parse_args()
    asyncio.run(run(apply=args.apply))


if __name__ == "__main__":
    main()
