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
async def check():
    engine = create_async_engine(DATABASE_URL)
    async with engine.connect() as conn:
        try:
            res = await conn.execute(text("SELECT count(*) FROM personalloan"))
            count = res.scalar()
            print(f"emergent_db count: {count}")
        except Exception as e:
            print(f"Error: {e}")

if __name__ == "__main__":
    asyncio.run(check())
