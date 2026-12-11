"""
Create a login (User) for every active EMPLOYEE staff member who has none yet,
and link it to their staff profile.

Run from the backend folder:
    .\\venv\\Scripts\\python.exe -m scripts.create_staff_logins            (dry run: shows the plan, changes nothing)
    .\\venv\\Scripts\\python.exe -m scripts.create_staff_logins --apply    (creates the logins)

Options:
    --same-password   ask once (hidden) for ONE password to give everyone,
                      instead of a random password per person
    --out PATH        where to save the username/password list
                      (default: D:\\Daxesh Data\\Daxesh Project\\Aemje\\new_logins_<db>_<time>.csv)

Safety:
- Dry run by default. With --apply you must type the database name to confirm.
- Skips inactive staff, partners, and staff already linked to a login.
- Never prints passwords on screen; they are written only to the --out file,
  which must be outside the git repository.
- New logins get role STAFF. Change roles / module access in the UI afterwards.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import getpass
import os
import re
import secrets
import string
import sys
from datetime import datetime
from pathlib import Path

from sqlmodel import select

DEFAULT_OUT_DIR = Path(r"D:\Daxesh Data\Daxesh Project\Aemje")
ALPHABET = "".join(c for c in string.ascii_letters + string.digits if c not in "O0Il1")


def db_name_from_env() -> str:
    url = os.environ.get("DATABASE_URL", "")
    return url.rsplit("/", 1)[-1].split("?", 1)[0] if url else ""


def random_password(length: int = 10) -> str:
    while True:
        pw = "".join(secrets.choice(ALPHABET) for _ in range(length))
        if any(c.isdigit() for c in pw) and any(c.isalpha() for c in pw):
            return pw


def base_username(name: str) -> list[str]:
    words = [re.sub(r"[^a-z]", "", w.lower()) for w in name.split()]
    words = [w for w in words if w]
    if not words:
        return ["user"]
    first = words[0]
    options = [first]
    if len(words) > 1:
        options.append(f"{first}.{words[-1][0]}")
        options.append(f"{first}.{words[-1]}")
    return options


def pick_username(name: str, taken: set[str]) -> str:
    for option in base_username(name):
        if option not in taken:
            return option
    root = base_username(name)[0]
    n = 2
    while f"{root}{n}" in taken:
        n += 1
    return f"{root}{n}"


def inside_repo(path: Path) -> bool:
    repo_root = Path(__file__).resolve().parents[2]
    try:
        path.resolve().relative_to(repo_root)
        return True
    except ValueError:
        return False


async def run(apply: bool, same_password: bool, out_path: Path | None) -> int:
    from server import Role, Staff, StaffType, User, async_session, get_password_hash

    db = db_name_from_env()
    async with async_session() as session:
        users = (await session.execute(select(User))).scalars().all()
        staff = (await session.execute(select(Staff).order_by(Staff.name))).scalars().all()

        taken = {u.username.lower() for u in users}
        linked = {u.linked_staff_id for u in users if u.linked_staff_id}

        plan, skipped = [], []
        for s in staff:
            if s.id in linked:
                skipped.append((s.name, "already has a login"))
            elif s.is_active is False:
                skipped.append((s.name, "inactive"))
            elif str(getattr(s.staff_type, "value", s.staff_type)).upper() != StaffType.EMPLOYEE.value:
                skipped.append((s.name, f"type {getattr(s.staff_type, 'value', s.staff_type)}"))
            else:
                username = pick_username(s.name, taken)
                taken.add(username)
                plan.append((s, username))

        print(f"\nDatabase: {db}")
        print(f"\nWill create {len(plan)} login(s) (role STAFF, linked to staff profile):")
        for s, username in plan:
            print(f"  {s.name:<35} -> {username}")
        if skipped:
            print(f"\nSkipped {len(skipped)}:")
            for name, why in skipped:
                print(f"  {name:<35} ({why})")

        if not plan:
            print("\nNothing to do.")
            return 0
        if not apply:
            print("\nDry run only. Nothing was changed. Re-run with --apply to create these logins.")
            return 0

        if out_path is None:
            stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
            out_path = DEFAULT_OUT_DIR / f"new_logins_{db}_{stamp}.csv"
        if inside_repo(out_path):
            print(f"\nRefusing: the password file must be outside the git repo ({out_path}).")
            return 1
        if not out_path.parent.exists():
            print(f"\nRefusing: folder does not exist: {out_path.parent}")
            return 1

        typed = input(f"\nType the database name ({db}) to confirm creating {len(plan)} logins: ").strip()
        if typed != db:
            print("Not confirmed. Nothing was changed.")
            return 1

        shared = None
        if same_password:
            shared = getpass.getpass("Password for everyone: ")
            if len(shared) < 8 or getpass.getpass("Confirm password: ") != shared:
                print("Password too short (min 8) or did not match. Nothing was changed.")
                return 1

        rows = []
        for s, username in plan:
            password = shared or random_password()
            session.add(User(
                username=username,
                full_name=s.name,
                hashed_password=get_password_hash(password),
                role=Role.STAFF,
                linked_staff_id=s.id,
            ))
            rows.append((s.name, username, password))
        await session.commit()

    with open(out_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["name", "username", "password"])
        writer.writerows(rows)

    print(f"\nCreated {len(rows)} login(s) on {db}.")
    print(f"Usernames and passwords saved to: {out_path}")
    print("Hand each person their own login privately, then delete that file.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="actually create the logins")
    parser.add_argument("--same-password", action="store_true", help="ask for one password for everyone")
    parser.add_argument("--out", type=Path, default=None, help="path of the password CSV file")
    args = parser.parse_args()
    if not os.environ.get("DATABASE_URL"):
        print("DATABASE_URL is not set in this terminal.")
        return 1
    return asyncio.run(run(args.apply, args.same_password, args.out))


if __name__ == "__main__":
    sys.exit(main())
