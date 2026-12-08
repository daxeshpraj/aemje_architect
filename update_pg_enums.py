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

async def update_pg_enums():
    engine = create_async_engine(DATABASE_URL)
    
    commands = [
        # StaffType
        "ALTER TYPE stafftype ADD VALUE IF NOT EXISTS 'Employee'",
        "ALTER TYPE stafftype ADD VALUE IF NOT EXISTS 'Partner'",
        
        # StaffTransactionType
        "ALTER TYPE stafftransactiontype ADD VALUE IF NOT EXISTS 'Advance'",
        "ALTER TYPE stafftransactiontype ADD VALUE IF NOT EXISTS 'Expense'",
        "ALTER TYPE stafftransactiontype ADD VALUE IF NOT EXISTS 'Salary'",
        "ALTER TYPE stafftransactiontype ADD VALUE IF NOT EXISTS 'Settlement'",
        "ALTER TYPE stafftransactiontype ADD VALUE IF NOT EXISTS 'Profit Share'",
        
        # ProjectStatus
        "ALTER TYPE projectstatus ADD VALUE IF NOT EXISTS 'Active'",
        "ALTER TYPE projectstatus ADD VALUE IF NOT EXISTS 'Completed'",
        "ALTER TYPE projectstatus ADD VALUE IF NOT EXISTS 'On Hold'",
        
        # ProjectType
        "ALTER TYPE projecttype ADD VALUE IF NOT EXISTS 'Turnkey Project'",
        "ALTER TYPE projecttype ADD VALUE IF NOT EXISTS 'Consultation-based Project'",
    ]
    
    async with engine.connect() as conn:
        # ALTER TYPE cannot run inside a transaction block in some PG versions/drivers
        # But asyncpg usually handles this if we use connection directly
        for cmd in commands:
            try:
                print(f"Executing: {cmd}")
                await conn.execute(text(cmd))
                await conn.commit()
            except Exception as e:
                print(f"Error (probably already exists): {e}")
                await conn.rollback()
    
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(update_pg_enums())
