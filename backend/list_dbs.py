import asyncio
import os
import re
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

load_dotenv(Path(__file__).resolve().parent / ".env")
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")

# Connect to the server's postgres maintenance DB using the same credentials
BASE_URL = re.sub(r"/[^/?]+(\?.*)?$", "/postgres", DATABASE_URL)


async def list_dbs():
    engine = create_async_engine(BASE_URL)
    async with engine.connect() as conn:
        res = await conn.execute(text("SELECT datname FROM pg_database"))
        dbs = [row[0] for row in res]
        print(f"Databases: {dbs}")

if __name__ == "__main__":
    asyncio.run(list_dbs())
