import os
from pathlib import Path
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parent / "backend" / ".env")
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")

import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check():
    engine = create_async_engine(DATABASE_URL)
    async with engine.connect() as conn:
        print("Project Statuses:")
        res = await conn.execute(text('SELECT DISTINCT status FROM "project"'))
        for r in res.fetchall(): print(f"- {r[0]}")
        
        print("\nProject Types:")
        res = await conn.execute(text('SELECT DISTINCT project_type FROM "project"'))
        for r in res.fetchall(): print(f"- {r[0]}")
        
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(check())
