import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check():
    engine = create_async_engine('postgresql+asyncpg://postgres:Daxesh%249173@localhost:5432/aemje_architect_db')
    async with engine.connect() as conn:
        res = await conn.execute(text('SELECT DISTINCT staff_type FROM "staff"'))
        types = [r[0] for r in res.fetchall()]
        print("Staff types in database:")
        for t in types:
            print(f"- {t}")
    await engine.dispose()

if __name__ == "__main__":
    asyncio.run(check())
