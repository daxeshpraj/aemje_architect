import os
from pathlib import Path
from dotenv import load_dotenv
import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

load_dotenv(Path(__file__).resolve().parent / ".env")
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")
async def check_enums():
    engine = create_async_engine(DATABASE_URL)
    async with engine.connect() as conn:
        res = await conn.execute(text("SELECT n.nspname as schema, t.typname as type, e.enumlabel as value FROM pg_type t JOIN pg_enum e ON t.oid = e.enumtypid JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace"))
        for row in res:
            print(f"Enum {row[1]}: {row[2]}")

if __name__ == "__main__":
    asyncio.run(check_enums())
