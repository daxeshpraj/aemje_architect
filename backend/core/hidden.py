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
import time
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request
from sqlalchemy import and_, func, not_, or_, select, true
from sqlalchemy.exc import IntegrityError

from core.deps import get_current_user, get_session, oauth2_scheme

SHOW_HIDDEN_HEADER = "X-Show-Hidden"
PROJECT_NOT_FOUND = "Project not found"
VENDOR_NOT_FOUND = "Vendor not found"
CUSTOMER_NOT_FOUND = "Customer not found"
CANNOT_DELETE = "This record cannot be deleted"
HIDDEN_PROJECT_FIELDS = ("is_hidden", "hidden_at", "hidden_by")


def _hide_managers() -> set[str]:
    raw = os.environ.get("HIDE_MANAGERS", "")
    return {name.strip().casefold() for name in raw.split(",") if name.strip()}


def can_manage_hidden(user) -> bool:
    """True only if the user's username is listed in HIDE_MANAGERS."""
    username = (getattr(user, "username", None) or "").strip().casefold()
    return bool(username) and username in _hide_managers()


def show_hidden_requested(request, user) -> bool:
    """True only for a hide manager who asked to see hidden projects.

    The ask is the header `X-Show-Hidden: 1`, or on file URLs the query
    `?show_hidden=1` (image tags cannot send headers).
    """
    if not can_manage_hidden(user):
        return False
    if request.headers.get(SHOW_HIDDEN_HEADER) == "1":
        return True
    path = getattr(getattr(request, "url", None), "path", "") or ""
    query = getattr(request, "query_params", None)
    return (
        "/uploads/" in path
        and query is not None
        and query.get("show_hidden") == "1"
    )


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


async def require_hide_manager(current_user=Depends(get_current_user)):
    """FastAPI dependency: 403 unless the user is listed in HIDE_MANAGERS."""
    if not can_manage_hidden(current_user):
        raise HTTPException(status_code=403, detail="Not enough permissions")
    return current_user


async def require_hide_owner(
    request: Request,
    token: str | None = Depends(oauth2_scheme),
    session=Depends(get_session),
):
    """Hide/unhide routes look absent (404) to anyone who is not a hide manager.

    Missing login, bad login and a normal user all get the same 404.
    """
    from server import resolve_user_from_token

    if not token:
        raise HTTPException(status_code=404, detail="Not Found")
    try:
        user = await resolve_user_from_token(token, session, request)
    except HTTPException as exc:
        if exc.status_code == 401 and exc.detail == "Session expired":
            raise
        raise HTTPException(status_code=404, detail="Not Found")
    if not can_manage_hidden(user):
        raise HTTPException(status_code=404, detail="Not Found")
    return user


# Wrong hide/unhide passwords: 5 failures inside 15 minutes lock that user
# for 15 minutes. Kept in process memory; a restart clears it.
_PWD_WINDOW = 15 * 60
_PWD_LIMIT = 5
_pwd_failures: dict[str, list[float]] = {}
_pwd_locked_until: dict[str, float] = {}


def check_hide_password(user, password: str, verify) -> None:
    """403 on a wrong password, 429 while the user is locked out."""
    now = time.time()
    locked = _pwd_locked_until.get(user.id, 0)
    if locked > now:
        raise HTTPException(status_code=429, detail="Too many attempts. Try again later.")
    if locked:
        _pwd_locked_until.pop(user.id, None)
        _pwd_failures.pop(user.id, None)

    ok = False
    try:
        ok = bool(password) and verify(password, user.hashed_password)
    except Exception:
        ok = False
    if ok:
        _pwd_failures.pop(user.id, None)
        return

    recent = [t for t in _pwd_failures.get(user.id, []) if now - t < _PWD_WINDOW]
    recent.append(now)
    _pwd_failures[user.id] = recent
    if len(recent) >= _PWD_LIMIT:
        # This wrong try is still 403; the next tries are 429 for 15 minutes.
        _pwd_locked_until[user.id] = now + _PWD_WINDOW
    raise HTTPException(status_code=403, detail="Password incorrect")


def hide_managers() -> set[str]:
    return _hide_managers()


def username_is_hide_manager(username: str | None) -> bool:
    name = (username or "").strip().casefold()
    return bool(name) and name in _hide_managers()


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


def visible_vendor_clause(ctx: HiddenCtx):
    """WHERE clause for Vendor.

    Hidden when the vendor has payments/contracts and all of them are on hidden
    projects. A vendor with none stays visible.
    """
    from server import Vendor, VendorContract, VendorPayment

    if ctx.show_hidden:
        return true()
    links = (VendorPayment, VendorContract)
    no_entries = and_(*[Vendor.id.not_in(select(m.vendor_id)) for m in links])
    has_visible = [
        Vendor.id.in_(
            select(m.vendor_id).where(visible_link_clause(m.project_id, ctx))
        )
        for m in links
    ]
    return or_(no_entries, *has_visible)


def _name_key(column):
    return func.lower(func.trim(column))


def visible_customer_clause(ctx: HiddenCtx):
    """WHERE clause for Customer (matched to Project.client_name by name).

    Hidden when at least one project has the name and every such project is hidden.
    """
    from server import Customer, Project

    if ctx.show_hidden:
        return true()
    client = _name_key(Project.client_name)
    name = _name_key(Customer.name)
    return or_(
        name.not_in(select(client).where(Project.is_hidden.is_(True))),
        name.in_(select(client).where(Project.is_hidden.is_(False))),
    )


def visible_inquiry_clause(ctx: HiddenCtx):
    """WHERE clause for Inquiry: follows its customer."""
    from server import Customer, Inquiry

    if ctx.show_hidden:
        return true()
    hidden = select(Customer.id).where(not_(visible_customer_clause(ctx)))
    return or_(Inquiry.customer_id.is_(None), Inquiry.customer_id.not_in(hidden))


def visible_notification_clause(ctx: HiddenCtx):
    """WHERE clause for Notification: drop links to hidden tasks or projects."""
    from notifications.models import Notification
    from tasks.models import Task

    if ctx.show_hidden:
        return true()
    hidden = hidden_project_ids_subquery()
    hidden_task = Task.project_id.in_(hidden)
    return not_(
        or_(
            and_(
                Notification.link_type == "task",
                or_(
                    Notification.link_id.in_(select(Task.id).where(hidden_task)),
                    Notification.link_id.in_(select(Task.code).where(hidden_task)),
                ),
            ),
            and_(
                Notification.link_type == "project",
                Notification.link_id.in_(hidden),
            ),
        )
    )


async def hidden_ids_for(session, ctx: HiddenCtx) -> set[str]:
    """Ids this request must not see (for scrubbing stored values)."""
    if ctx.show_hidden:
        return set()
    return set((await session.execute(hidden_project_ids_subquery())).scalars().all())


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


async def _get_listed(session, model, clause, row_id, not_found: str):
    statement = select(model).where(model.id == row_id, clause)
    row = (await session.execute(statement)).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail=not_found)
    return row


async def get_visible_vendor(session, vendor_id, ctx: HiddenCtx):
    from server import Vendor

    return await _get_listed(
        session, Vendor, visible_vendor_clause(ctx), vendor_id, VENDOR_NOT_FOUND
    )


async def get_visible_customer(session, customer_id, ctx: HiddenCtx):
    from server import Customer

    return await _get_listed(
        session, Customer, visible_customer_clause(ctx), customer_id, CUSTOMER_NOT_FOUND
    )


async def get_visible_inquiry(session, inquiry_id, ctx: HiddenCtx):
    from server import Inquiry

    return await _get_listed(
        session, Inquiry, visible_inquiry_clause(ctx), inquiry_id, "Inquiry not found"
    )


async def ensure_staff_deletable(session, staff_ids) -> None:
    """Refuse (generic 400) to delete staff who have rows on hidden projects.

    Applies to everyone: the delete would remove hidden-project data.
    """
    from server import PartnerShare, StaffTransaction

    hidden = hidden_project_ids_subquery()
    for model in (StaffTransaction, PartnerShare):
        statement = select(model.id).where(
            model.staff_id.in_(staff_ids), model.project_id.in_(hidden)
        )
        if (await session.execute(statement.limit(1))).first() is not None:
            raise HTTPException(status_code=400, detail=CANNOT_DELETE)


async def execute_delete(session, *statements) -> None:
    """Run delete statements / flush pending deletes and commit.

    A foreign-key violation becomes a generic 400 instead of a server error.
    """
    try:
        for statement in statements:
            await session.execute(statement)
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise HTTPException(status_code=400, detail=CANNOT_DELETE)


async def ensure_upload_visible(session, relative_path: str, ctx: HiddenCtx) -> None:
    """404 a file referenced only by hidden-project purchases or tasks."""
    from server import LoosePurchase
    from tasks.models import Task, TaskActivity, TaskAttachment

    if ctx.show_hidden:
        return

    def matches(column):
        return column.endswith(relative_path, autoescape=True)

    sources = [
        (
            select(LoosePurchase.id).where(matches(LoosePurchase.image_url)),
            LoosePurchase.project_id,
        ),
        *[
            (
                select(model.id)
                .join(Task, Task.id == model.task_id)
                .where(matches(column)),
                Task.project_id,
            )
            for model, column in (
                (TaskAttachment, TaskAttachment.file_url),
                (TaskActivity, TaskActivity.attachment_url),
            )
        ],
    ]
    referenced = False
    for refs, project_column in sources:
        if (await session.execute(refs.limit(1))).first() is None:
            continue
        referenced = True
        visible = refs.where(visible_link_clause(project_column, ctx))
        if (await session.execute(visible.limit(1))).first() is not None:
            return
    if referenced:
        raise HTTPException(status_code=404, detail="File not found")


# --- responses ---------------------------------------------------------------

def strip_hidden_fields(data: dict, ctx: HiddenCtx) -> dict:
    """Remove is_hidden / hidden_at / hidden_by unless the user may manage them."""
    if not ctx.can_manage:
        for field in HIDDEN_PROJECT_FIELDS:
            data.pop(field, None)
    return data
