"""Auth and permission FastAPI dependencies.

Imported by server.py and by feature routers (attendance, tasks, ...).
Models and the async session factory remain in server to avoid a large move;
they are loaded lazily inside these callables to prevent circular imports.
"""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, HTTPException
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.ext.asyncio import AsyncSession
from sqlmodel import select

_BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(_BACKEND_DIR / ".env")

SECRET_KEY = os.environ.get("JWT_SECRET_KEY")
if not SECRET_KEY:
    raise RuntimeError("JWT_SECRET_KEY is required. Set it in backend/.env")
ALGORITHM = "HS256"

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/auth/login", auto_error=False)


async def get_session() -> AsyncSession:
    from server import async_session

    async with async_session() as session:
        yield session


async def get_current_user(
    token: str = Depends(oauth2_scheme),
    session: AsyncSession = Depends(get_session),
):
    from server import User

    credentials_exception = HTTPException(
        status_code=401,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if not token:
        raise credentials_exception

    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if username is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    statement = select(User).where(User.username == username)
    result = await session.execute(statement)
    user = result.scalar_one_or_none()

    if user is None:
        raise credentials_exception
    return user


async def get_admin_user(current_user=Depends(get_current_user)):
    from server import Role

    if current_user.role != Role.ADMIN:
        raise HTTPException(status_code=403, detail="Not enough permissions")
    return current_user


# Module ids match RoleManagement.js / App.js PageWrapper gates (not legacy DB ids
# like finance-menu, sales-menu, projects-menu, quotations, loose-expenses, employees).
# Guards use route decorator dependencies=[Depends(...)] so 403 runs before body validation.
async def user_has_module(session: AsyncSession, user, module_id: str) -> bool:
    from server import PermissionMapping, Role

    if user.role == Role.ADMIN:
        return True
    role_value = user.role.value if isinstance(user.role, Role) else str(user.role)
    # PermissionMapping may contain duplicate rows from legacy syncs; never use scalar_one*.
    statement = (
        select(PermissionMapping.id)
        .where(
            PermissionMapping.role == role_value,
            PermissionMapping.module_id == module_id,
            PermissionMapping.is_enabled == True,
        )
        .limit(1)
    )
    result = await session.execute(statement)
    return result.scalar_one_or_none() is not None


# Private alias kept for call sites that still use the underscore name.
_user_has_module = user_has_module


def require_module(module_id: str):
    async def _require_module(
        current_user=Depends(get_current_user),
        session: AsyncSession = Depends(get_session),
    ):
        if await user_has_module(session, current_user, module_id):
            return current_user
        raise HTTPException(status_code=403, detail="Not enough permissions")

    return _require_module


def require_any_module(*module_ids: str):
    async def _require_any_module(
        current_user=Depends(get_current_user),
        session: AsyncSession = Depends(get_session),
    ):
        from server import Role

        if current_user.role == Role.ADMIN:
            return current_user
        for module_id in module_ids:
            if await user_has_module(session, current_user, module_id):
                return current_user
        raise HTTPException(status_code=403, detail="Not enough permissions")

    return _require_any_module
