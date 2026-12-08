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

async def revert_data():
    engine = create_async_engine(DATABASE_URL)
    
    mapping = {
        "staff": {
            "staff_type": {
                "Employee": "EMPLOYEE",
                "Partner": "PARTNER"
            }
        },
        "stafftransaction": {
            "transaction_type": {
                "Advance": "ADVANCE",
                "Expense": "EXPENSE",
                "Salary": "SALARY",
                "Settlement": "SETTLEMENT",
                "Profit Share": "PROFIT_SHARE"
            }
        },
        "project": {
            "status": {
                "Active": "ACTIVE",
                "Completed": "COMPLETED",
                "On Hold": "ON_HOLD"
            },
            "project_type": {
                "Turnkey Project": "TURNKEY",
                "Consultation-based Project": "CONSULTATION"
            }
        }
    }
    
    async with engine.begin() as conn:
        for table, columns in mapping.items():
            for column, values in columns.items():
                for old, new in values.items():
                    print(f"Reverting {table}.{column}: {old} -> {new}")
                    await conn.execute(
                        text(f'UPDATE "{table}" SET {column} = :new WHERE {column} = :old'),
                        {"new": new, "old": old}
                    )
        
    print("Revert completed.")
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(revert_data())
