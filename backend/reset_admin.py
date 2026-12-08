import asyncio
import getpass
from sqlmodel import select
from server import User, async_session, get_password_hash


def prompt_password():
    password = getpass.getpass("New admin password (min 10 characters): ")
    if len(password) < 10:
        raise SystemExit("Password must be at least 10 characters.")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise SystemExit("Passwords do not match.")
    return password


async def reset_admin_password():
    password = prompt_password()
    async with async_session() as session:
        statement = select(User).where(User.username == "admin")
        result = await session.execute(statement)
        user = result.scalar_one_or_none()
        if user:
            user.hashed_password = get_password_hash(password)
            session.add(user)
            await session.commit()
            print("Admin password reset successfully.")
        else:
            print("Admin user not found")


if __name__ == "__main__":
    asyncio.run(reset_admin_password())
