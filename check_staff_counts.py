import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check():
    engine = create_async_engine('postgresql+asyncpg://postgres:Daxesh%249173@localhost:5432/aemje_architect_db')
    async with engine.connect() as conn:
        res = await conn.execute(text('SELECT staff_type, count(*) FROM "staff" GROUP BY staff_type'))
        rows = res.fetchall()
        print("Staff counts by type:")
        for r in rows:
            print(f"- {r[0]}: {r[1]}")
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(check())
