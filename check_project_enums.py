import asyncio
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy import text

async def check():
    engine = create_async_engine('postgresql+asyncpg://postgres:Daxesh%249173@localhost:5432/aemje_architect_db')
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
