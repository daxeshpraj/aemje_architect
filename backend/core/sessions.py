"""Server-side login sessions and username lockout.

A JWT is accepted only when its jti names a usersession row that is not
revoked and not expired. Settings come from the environment, with the
defaults below.
"""

from __future__ import annotations

import os
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request
from jose import JWTError, jwt
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.deps import ALGORITHM, SECRET_KEY

SESSION_EXPIRED = "Session expired"
LOCKED_DETAIL = "Too many attempts. Try again in 15 minutes."
_LOCAL = {"127.0.0.1", "::1"}


def _int_env(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    try:
        value = int(raw) if raw else default
    except ValueError:
        value = default
    return value if value > 0 else default


def idle_minutes() -> int:
    return _int_env("SESSION_IDLE_MINUTES", 10)


def max_hours() -> int:
    return _int_env("SESSION_MAX_HOURS", 12)


def max_attempts() -> int:
    return _int_env("LOGIN_MAX_ATTEMPTS", 3)


def lock_minutes() -> int:
    return _int_env("LOGIN_LOCK_MINUTES", 15)


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def client_ip(request: Request) -> str | None:
    """Direct client IP. X-Forwarded-For is trusted only from localhost."""
    direct = request.client.host if request.client else None
    if direct in _LOCAL:
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            first = forwarded.split(",")[0].strip()
            if first:
                return first[:100]
    return direct


def user_agent(request: Request) -> str | None:
    value = request.headers.get("user-agent")
    return value[:500] if value else None


def username_key(username: str | None) -> str:
    return (username or "").strip().casefold()


async def write_login_log(
    session: AsyncSession,
    request: Request,
    username: str,
    *,
    success: bool,
    reason: str,
    user_id: str | None,
) -> None:
    from server import LoginLog

    session.add(
        LoginLog(
            id=str(uuid.uuid4()),
            username_tried=username_key(username) or "(blank)",
            user_id=user_id,
            success=success,
            reason=reason,
            ip=client_ip(request),
            user_agent=user_agent(request),
            created_at=utcnow(),
        )
    )


async def _recent_failures(session: AsyncSession, key: str, since: datetime) -> list:
    from server import LoginLog

    result = await session.execute(
        select(LoginLog.created_at)
        .where(
            LoginLog.username_tried == key,
            LoginLog.success.is_(False),
            LoginLog.reason.in_(("BAD_PASSWORD", "UNKNOWN_USER")),
            LoginLog.created_at >= since,
        )
        .order_by(LoginLog.created_at.asc())
    )
    return list(result.scalars().all())


async def username_is_locked(session: AsyncSession, username: str, user) -> bool:
    """True when this username is inside a lock window."""
    now = utcnow()
    if user is not None and user.locked_until is not None:
        if user.locked_until > now:
            return True
        # Lock ended. Failures from before that moment do not count again.
        since = user.locked_until
    else:
        since = now - timedelta(minutes=lock_minutes())

    failures = await _recent_failures(session, username_key(username), since)
    if user is not None:
        return False
    if len(failures) < max_attempts():
        return False
    locked_at = failures[max_attempts() - 1]
    return locked_at + timedelta(minutes=lock_minutes()) > now


async def record_failed_login(session: AsyncSession, user) -> None:
    """After a failure is logged, lock a known user once the attempt limit is hit."""
    if user is None:
        return
    now = utcnow()
    since = now - timedelta(minutes=lock_minutes())
    if user.locked_until is not None and user.locked_until <= now:
        since = max(since, user.locked_until)
    failures = await _recent_failures(session, username_key(user.username), since)
    if len(failures) >= max_attempts():
        user.locked_until = now + timedelta(minutes=lock_minutes())
        session.add(user)


async def create_session(session: AsyncSession, request: Request, user) -> tuple[str, datetime]:
    from server import UserSession

    now = utcnow()
    expires = now + timedelta(hours=max_hours())
    row = UserSession(
        id=str(uuid.uuid4()),
        user_id=user.id,
        created_at=now,
        last_seen_at=now,
        expires_at=expires,
        ip=client_ip(request),
        user_agent=user_agent(request),
    )
    session.add(row)
    user.locked_until = None
    session.add(user)
    return row.id, expires


def encode_token(username: str, role, jti: str, expires_at: datetime) -> str:
    exp = expires_at.replace(tzinfo=timezone.utc)
    return jwt.encode(
        {"sub": username, "role": role, "jti": jti, "exp": exp},
        SECRET_KEY,
        algorithm=ALGORITHM,
    )


def _session_error() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail=SESSION_EXPIRED,
        headers={"WWW-Authenticate": "Bearer"},
    )


async def authenticate_token(token: str | None, session: AsyncSession, request: Request):
    """Return the user for a live session token, or raise 401."""
    from server import User, UserSession

    if not token:
        raise HTTPException(
            status_code=401,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        raise _session_error()

    jti = payload.get("jti")
    username = payload.get("sub")
    if not jti or not username:
        raise _session_error()

    row = await session.get(UserSession, jti)
    now = utcnow()
    if (
        row is None
        or row.revoked_at is not None
        or row.expires_at <= now
    ):
        raise _session_error()

    if row.last_seen_at + timedelta(minutes=idle_minutes()) < now:
        row.revoked_at = now
        row.revoked_reason = "IDLE"
        session.add(row)
        await session.commit()
        raise _session_error()

    user = await session.get(User, row.user_id)
    if user is None or user.username != username:
        raise _session_error()

    background = request.headers.get("x-background") == "1"
    if not background and row.last_seen_at + timedelta(seconds=60) <= now:
        row.last_seen_at = now
        session.add(row)
        await session.commit()
    return user


async def revoke_session(session: AsyncSession, session_id: str, reason: str) -> bool:
    from server import UserSession

    row = await session.get(UserSession, session_id)
    if row is None or row.revoked_at is not None:
        return False
    row.revoked_at = utcnow()
    row.revoked_reason = reason
    session.add(row)
    return True


async def revoke_user_sessions(
    session: AsyncSession,
    user_id: str,
    reason: str,
    *,
    except_id: str | None = None,
) -> int:
    from server import UserSession

    result = await session.execute(
        select(UserSession).where(
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
        )
    )
    now = utcnow()
    count = 0
    for row in result.scalars().all():
        if except_id and row.id == except_id:
            continue
        row.revoked_at = now
        row.revoked_reason = reason
        session.add(row)
        count += 1
    return count


def current_jti(request: Request) -> str | None:
    auth = request.headers.get("authorization") or ""
    if not auth.lower().startswith("bearer "):
        return None
    token = auth.split(" ", 1)[1].strip()
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM]).get("jti")
    except JWTError:
        return None
