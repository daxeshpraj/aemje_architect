import asyncio
import os
from pathlib import Path
from dotenv import load_dotenv
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession
from sqlalchemy.orm import sessionmaker
from server import User

load_dotenv(Path(__file__).resolve().parent / ".env")


async def test_login():
    DATABASE_URL = os.environ.get("DATABASE_URL")
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")
    engine = create_async_engine(DATABASE_URL)
    async_session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async with async_session() as session:
        statement = select(User).where(User.username == "admin")
        result = await session.execute(statement)
        user = result.scalar_one_or_none()

        if not user:
            print("User admin not found")
            return

        print(f"User found: {user.username}, Role: {user.role}")
        print("User object is valid.")

    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(test_login())
