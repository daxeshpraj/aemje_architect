"""
Manual smoke tests for Step 0.3 upload hardening.
Never prints tokens or passwords.
"""
from __future__ import annotations

import getpass
import os
import shutil
import sys
import tempfile
from pathlib import Path

import requests

BASE = os.environ.get("API_BASE", "http://127.0.0.1:8000").rstrip("/")
REPO_ROOT = Path(__file__).resolve().parents[1]
UPLOAD_DIR = REPO_ROOT / "backend" / "uploads"

# Minimal 1x1 PNG
PNG_1X1 = bytes(
    [
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
        0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41,
        0x54, 0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00,
        0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xFE,
        0xD4, 0xEF, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
        0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ]
)

# Tiny valid-enough PDF
PDF_TINY = b"""%PDF-1.1
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>endobj
xref
0 4
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
trailer<< /Size 4 /Root 1 0 R >>
startxref
190
%%EOF
"""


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


def local_path_from_url(url: str) -> Path | None:
    if not url or not url.startswith("/uploads/"):
        return None
    rel = url[len("/uploads/") :]
    parts = [p for p in rel.split("/") if p and p != ".."]
    if not parts:
        return None
    return UPLOAD_DIR.joinpath(*parts)


def main() -> int:
    # Usernames from env only. Passwords are typed in the terminal via getpass (never chat/env).
    admin_user = require_env_username("ADMIN_USER")
    staff_user = require_env_username("STAFF_USER")
    admin_pass = getpass.getpass(f"Password for {admin_user}: ")
    staff_pass = getpass.getpass(f"Password for {staff_user}: ")

    admin_token = login(admin_user, admin_pass)
    staff_token = login(staff_user, staff_pass)
    admin_pass = ""
    staff_pass = ""

    results: list[tuple[str, str, str, str]] = []
    uploaded_urls: list[str] = []

    def record(check: str, expected: str, got: str, ok: bool):
        results.append((check, expected, got, "PASS" if ok else "FAIL"))

    tmp = Path(tempfile.mkdtemp(prefix="upload_tests_"))
    try:
        png_path = tmp / "ok.png"
        pdf_path = tmp / "ok.pdf"
        exe_path = tmp / "malware.exe"
        fake_png = tmp / "fake.png"
        big_png = tmp / "big.png"

        png_path.write_bytes(PNG_1X1)
        pdf_path.write_bytes(PDF_TINY)
        exe_path.write_bytes(b"MZ" + b"\x00" * 64)
        fake_png.write_text("this is not a png", encoding="utf-8")
        # 11 MB with PNG signature prefix so extension/content-type look like png
        big_png.write_bytes(PNG_1X1 + (b"\0" * (11 * 1024 * 1024)))

        auth = {"Authorization": f"Bearer {admin_token}"}
        staff_auth = {"Authorization": f"Bearer {staff_token}"}

        # a
        with png_path.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "general"},
                headers=auth,
                files={"file": ("ok.png", f, "image/png")},
                timeout=60,
            )
        url_a = ""
        ok = r.status_code == 200
        if ok:
            url_a = (r.json() or {}).get("url") or ""
            ok = url_a.startswith("/uploads/general/")
            if url_a:
                uploaded_urls.append(url_a)
        record("a upload PNG folder=general", "200 + /uploads/general/", f"{r.status_code} url_ok={url_a.startswith('/uploads/general/') if url_a else False}", ok)

        # b
        with pdf_path.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "tasks"},
                headers=auth,
                files={"file": ("ok.pdf", f, "application/pdf")},
                timeout=60,
            )
        if r.status_code == 200:
            u = (r.json() or {}).get("url") or ""
            if u:
                uploaded_urls.append(u)
        record("b upload PDF folder=tasks", "200", str(r.status_code), r.status_code == 200)

        # c
        with exe_path.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "general"},
                headers=auth,
                files={"file": ("malware.exe", f, "application/octet-stream")},
                timeout=60,
            )
        record("c upload .exe", "400", str(r.status_code), r.status_code == 400)

        # d text renamed as .png with mismatched content-type
        with fake_png.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "general"},
                headers=auth,
                files={"file": ("fake.png", f, "text/plain")},
                timeout=60,
            )
        if r.status_code == 200:
            u = (r.json() or {}).get("url") or ""
            if u:
                uploaded_urls.append(u)
        record("d upload text as .png", "400", str(r.status_code), r.status_code == 400)

        # e
        with big_png.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "general"},
                headers=auth,
                files={"file": ("big.png", f, "image/png")},
                timeout=120,
            )
        if r.status_code == 200:
            u = (r.json() or {}).get("url") or ""
            if u:
                uploaded_urls.append(u)
        record("e upload 11MB png", "400", str(r.status_code), r.status_code == 400)

        # f
        with png_path.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "hack"},
                headers=auth,
                files={"file": ("ok.png", f, "image/png")},
                timeout=60,
            )
        record("f upload folder=hack", "400", str(r.status_code), r.status_code == 400)

        # g
        with png_path.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "general"},
                files={"file": ("ok.png", f, "image/png")},
                timeout=60,
            )
        record("g upload no token", "401", str(r.status_code), r.status_code == 401)

        # h / i / j depend on a
        if url_a:
            r = requests.get(f"{BASE}/api{url_a}", headers=auth, timeout=30)
            ctype = (r.headers.get("content-type") or "").split(";")[0].strip().lower()
            record(
                "h GET with Authorization",
                "200 image/png",
                f"{r.status_code} {ctype}",
                r.status_code == 200 and ctype == "image/png",
            )

            r = requests.get(f"{BASE}/api{url_a}", params={"token": admin_token}, timeout=30)
            record("i GET with ?token=", "200", str(r.status_code), r.status_code == 200)

            r = requests.get(f"{BASE}/api{url_a}", timeout=30)
            record("j GET with no token", "401", str(r.status_code), r.status_code == 401)

            # k old static path
            r = requests.get(f"{BASE}{url_a}", timeout=30)
            record("k GET old /uploads static path", "404", str(r.status_code), r.status_code == 404)
        else:
            record("h GET with Authorization", "200 image/png", "skipped (no url from a)", False)
            record("i GET with ?token=", "200", "skipped (no url from a)", False)
            record("j GET with no token", "401", "skipped (no url from a)", False)
            record("k GET old /uploads static path", "404", "skipped (no url from a)", False)

        # l traversal
        r1 = requests.get(f"{BASE}/api/uploads/../server.py", headers=auth, timeout=30)
        r2 = requests.get(f"{BASE}/api/uploads/%2e%2e/server.py", headers=auth, timeout=30)
        record(
            "l traversal ../ and %2e%2e",
            "404 / 404",
            f"{r1.status_code} / {r2.status_code}",
            r1.status_code == 404 and r2.status_code == 404,
        )

        # m selfies admin upload, staff forbidden, admin ok
        selfie_url = ""
        with png_path.open("rb") as f:
            r = requests.post(
                f"{BASE}/api/upload",
                params={"folder": "selfies"},
                headers=auth,
                files={"file": ("selfie.png", f, "image/png")},
                timeout=60,
            )
        if r.status_code == 200:
            selfie_url = (r.json() or {}).get("url") or ""
            if selfie_url:
                uploaded_urls.append(selfie_url)
        if selfie_url:
            r_staff = requests.get(f"{BASE}/api{selfie_url}", headers=staff_auth, timeout=30)
            r_admin = requests.get(f"{BASE}/api{selfie_url}", headers=auth, timeout=30)
            record(
                "m selfies staff=403 admin=200",
                "403 / 200",
                f"{r_staff.status_code} / {r_admin.status_code}",
                r_staff.status_code == 403 and r_admin.status_code == 200,
            )
        else:
            record("m selfies staff=403 admin=200", "403 / 200", f"upload_status={r.status_code}", False)

        # n legacy flat file
        flat_files = []
        if UPLOAD_DIR.exists():
            flat_files = [p for p in UPLOAD_DIR.iterdir() if p.is_file()]
        if flat_files:
            name = flat_files[0].name
            r = requests.get(
                f"{BASE}/api/uploads/{name}",
                params={"token": admin_token},
                timeout=30,
            )
            record("n legacy flat GET", "200", str(r.status_code), r.status_code == 200)
        else:
            record("n legacy flat GET", "200 or skip", "SKIP (no flat files)", True)

        # o logos public
        logos_dir = UPLOAD_DIR / "logos"
        logo_files = []
        if logos_dir.exists():
            logo_files = [p for p in logos_dir.iterdir() if p.is_file()]
        if logo_files:
            name = logo_files[0].name
            r = requests.get(f"{BASE}/api/uploads/logos/{name}", timeout=30)
            record("o logos public GET", "200", str(r.status_code), r.status_code == 200)
        else:
            record("o logos public GET", "200 or skip", "SKIP (no logo files)", True)

    finally:
        # delete uploaded files created by this run
        for url in uploaded_urls:
            path = local_path_from_url(url)
            if path and path.exists():
                try:
                    path.unlink()
                except OSError:
                    pass
        shutil.rmtree(tmp, ignore_errors=True)

    # wipe tokens from locals
    admin_token = ""
    staff_token = ""

    print("Check | Expected | Got | PASS/FAIL")
    print("-" * 88)
    failed = 0
    for check, expected, got, status in results:
        print(f"{check} | {expected} | {got} | {status}")
        if status == "FAIL":
            failed += 1
    print("-" * 88)
    print(f"Summary: {len(results) - failed} PASS, {failed} FAIL")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
