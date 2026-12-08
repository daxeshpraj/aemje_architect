import os
from dotenv import load_dotenv

import asyncio
import sys
from pathlib import Path
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

load_dotenv(Path(__file__).resolve().parent / ".env")
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")
engine = create_async_engine(DATABASE_URL)

async def migrate():
    mapping = {
        "staff": ["staff_type"],
        "stafftransaction": ["transaction_type"],
        "project": ["status", "project_type"],
        "vendorpayment": ["payment_mode"],
        "customerpayment": ["payment_mode"],
        "looseexpense": ["payment_mode"],
        "serviceexpense": ["payment_mode"],
    }
    
    for table, columns in mapping.items():
        for column in columns:
            async with engine.begin() as conn:
                try:
                    print(f"Normalizing {table}.{column}...")
                    await conn.execute(text(f'UPDATE "{table}" SET {column} = UPPER({column}) WHERE {column} IS NOT NULL'))
                except Exception as e:
                    print(f"Error normalizing {table}.{column}: {e}")

if __name__ == "__main__":
    asyncio.run(migrate())
