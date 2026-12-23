"""Owner-controlled "hidden projects" helpers.

Rule: unless `ctx.show_hidden` is true, the backend behaves as if hidden
projects and everything linked to them do not exist, for every user.

Who may manage / reveal hidden projects is decided only by the HIDE_MANAGERS
env var (comma-separated usernames). Roles, including ADMIN, grant nothing here.

Use these helpers for every project-related query; do not hand-write filters.
Server models are imported lazily: server imports the routers that import us.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request
from sqlalchemy import or_, select, true

from core.deps import get_current_user

SHOW_HIDDEN_HEADER = "X-Show-Hidden"
PROJECT_NOT_FOUND = "Project not found"
HIDDEN_PROJECT_FIELDS = ("is_hidden", "hidden_at", "hidden_by")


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


@dataclass(frozen=True)
class HiddenCtx:
    show_hidden: bool = False
    can_manage: bool = False


def hidden_ctx_for(request, user) -> HiddenCtx:
    """For routes that resolve the user themselves (e.g. token in query string)."""
    return HiddenCtx(
        show_hidden=show_hidden_requested(request, user),
        can_manage=can_manage_hidden(user),
    )


async def get_hidden_ctx(
    request: Request, current_user=Depends(get_current_user)
) -> HiddenCtx:
    """FastAPI dependency."""
    return hidden_ctx_for(request, current_user)


# --- query clauses -----------------------------------------------------------

def hidden_project_ids_subquery():
    """SELECT project.id WHERE is_hidden."""
    from server import Project

    return select(Project.id).where(Project.is_hidden.is_(True))


def visible_project_clause(ctx: HiddenCtx):
    """WHERE clause for queries on Project."""
    from server import Project

    if ctx.show_hidden:
        return true()
    return Project.is_hidden.is_(False)


def visible_link_clause(column, ctx: HiddenCtx):
    """WHERE clause for any table's project_id column. NULL stays visible."""
    if ctx.show_hidden:
        return true()
    return or_(column.is_(None), column.not_in(hidden_project_ids_subquery()))


# --- guards ------------------------------------------------------------------

async def ensure_project_visible(session, project_id, ctx: HiddenCtx):
    """Return the project, or 404 if it is missing or hidden from this request.

    Missing and hidden give the same answer. `None` (no project link) passes.
    """
    from server import Project

    if project_id is None:
        return None
    project = await session.get(Project, project_id)
    if project is None or (project.is_hidden and not ctx.show_hidden):
        raise HTTPException(status_code=404, detail=PROJECT_NOT_FOUND)
    return project


async def ensure_scope_visible(session, scope_id, ctx: HiddenCtx) -> None:
    """A scope_id must not point into a hidden project."""
    from server import ProjectScope

    if not scope_id:
        return
    scope = await session.get(ProjectScope, scope_id)
    if scope is not None:
        await ensure_project_visible(session, scope.project_id, ctx)


async def get_visible_row(session, model, row_id, ctx: HiddenCtx, not_found: str):
    """Fetch a project-linked row by id.

    A row of a hidden project gets the same 404 as a row that does not exist.
    """
    statement = select(model).where(
        model.id == row_id, visible_link_clause(model.project_id, ctx)
    )
    row = (await session.execute(statement)).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail=not_found)
    return row


async def ensure_upload_visible(session, relative_path: str, ctx: HiddenCtx) -> None:
    """404 a file referenced only by purchases of hidden projects."""
    from server import LoosePurchase

    if ctx.show_hidden:
        return
    refs = select(LoosePurchase.id).where(
        LoosePurchase.image_url.endswith(relative_path, autoescape=True)
    )
    if (await session.execute(refs.limit(1))).first() is None:
        return
    visible = refs.where(visible_link_clause(LoosePurchase.project_id, ctx))
    if (await session.execute(visible.limit(1))).first() is None:
        raise HTTPException(status_code=404, detail="File not found")


# --- responses ---------------------------------------------------------------

def strip_hidden_fields(data: dict, ctx: HiddenCtx) -> dict:
    """Remove is_hidden / hidden_at / hidden_by unless the user may manage them."""
    if not ctx.can_manage:
        for field in HIDDEN_PROJECT_FIELDS:
            data.pop(field, None)
    return data
