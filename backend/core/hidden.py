"""Owner-controlled "hidden projects" helpers.

Who may manage / reveal hidden projects is decided only by the HIDE_MANAGERS
env var (comma-separated usernames). Roles, including ADMIN, grant nothing here.
"""

from __future__ import annotations

import os

from sqlalchemy import select

SHOW_HIDDEN_HEADER = "X-Show-Hidden"


def _hide_managers() -> set[str]:
    raw = os.environ.get("HIDE_MANAGERS", "")
    return {name.strip().casefold() for name in raw.split(",") if name.strip()}


def can_manage_hidden(user) -> bool:
    """True only if the user's username is listed in HIDE_MANAGERS."""
    username = (getattr(user, "username", None) or "").strip().casefold()
    return bool(username) and username in _hide_managers()


def show_hidden_requested(request, user) -> bool:
    """True only for a hide manager who sent the header `X-Show-Hidden: 1`."""
    return can_manage_hidden(user) and request.headers.get(SHOW_HIDDEN_HEADER) == "1"


def hidden_project_ids_subquery():
    """SELECT project.id WHERE is_hidden — for use in `.not_in(...)` filters."""
    from server import Project  # lazy: server imports the routers that import us

    return select(Project.id).where(Project.is_hidden.is_(True))
