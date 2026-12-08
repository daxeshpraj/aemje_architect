import asyncio
import getpass
import uuid
import os
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from dotenv import load_dotenv
from sqlmodel import SQLModel, Field, select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.orm import sessionmaker
from passlib.context import CryptContext

load_dotenv(Path(__file__).resolve().parent / "backend" / ".env")
DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is required. Set it in backend/.env")


class Role(str, Enum):
    ADMIN = "ADMIN"
    USER = "USER"


class User(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    username: str = Field(index=True, unique=True)
    full_name: str
    hashed_password: str
    role: Role = Role.USER
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc).replace(tzinfo=None))


engine = create_async_engine(DATABASE_URL, echo=False)
async_session = sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
pwd_context = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")


def prompt_password():
    password = getpass.getpass("New admin password (min 10 characters): ")
    if len(password) < 10:
        raise SystemExit("Password must be at least 10 characters.")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise SystemExit("Passwords do not match.")
    return password


async def force_create_admin():
    password = prompt_password()
    print("Connecting to database from env DATABASE_URL...")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(SQLModel.metadata.create_all)
            print("Database connected and tables verified.")

        async with async_session() as session:
            stmt = select(User).where(User.username == "admin")
            result = await session.execute(stmt)
            existing_user = result.scalars().first()

            if existing_user:
                print("Admin user already exists. Updating password...")
                existing_user.hashed_password = pwd_context.hash(password)
                session.add(existing_user)
            else:
                print("Creating new Admin user...")
                new_user = User(
                    username="admin",
                    full_name="System Administrator",
                    hashed_password=pwd_context.hash(password),
                    role=Role.ADMIN,
                )
                session.add(new_user)

            await session.commit()
            print("SUCCESS: Admin user 'admin' is ready in the database.")

    except Exception as e:
        print(f"ERROR: {e}")


if __name__ == "__main__":
    asyncio.run(force_create_admin())
