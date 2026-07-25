import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check_pg_enums():
    engine = create_async_engine('postgresql+asyncpg://postgres:Daxesh%249173@localhost:5432/aemje_architect_db')
    async with engine.connect() as conn:
        res = await conn.execute(text("""
            SELECT t.typname, e.enumlabel
            FROM pg_type t 
            JOIN pg_enum e ON t.oid = e.enumtypid  
            ORDER BY t.typname, e.enumsortorder;
        """))
        rows = res.fetchall()
        print("PostgreSQL Enum Types and Values:")
        current_type = None
        for r in rows:
            if r[0] != current_type:
                current_type = r[0]
                print(f"\nType: {current_type}")
            print(f"  - {r[1]}")
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(check_pg_enums())
