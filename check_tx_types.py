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
        res = await conn.execute(text('SELECT DISTINCT transaction_type FROM "stafftransaction"'))
        types = [r[0] for r in res.fetchall()]
        print("Staff transaction types in database:")
        for t in types:
            print(f"- {t}")
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(check())
