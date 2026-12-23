"""Tasks API — prefix /tasks. Schema is Alembic-owned; no create_all here."""

from __future__ import annotations

import uuid
from datetime import date as DateOnly
from datetime import datetime, time, timedelta
from typing import Dict, List, Optional, Set, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, case, func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from core.deps import (
    get_current_user,
    get_session,
    require_any_module,
    require_module,
    user_has_module,
)
from core.hidden import (
    CANNOT_DELETE,
    HiddenCtx,
    ensure_project_visible,
    get_hidden_ctx,
    get_visible_row,
    hidden_ids_for,
    visible_link_clause,
    visible_project_clause,
)
from core.timeutil import IST, UTC
from tasks.models import (
    ChecklistTemplate,
    Task,
    TaskActivity,
    TaskActivityType,
    TaskAttachment,
    TaskAutomation,
    TaskChecklistItem,
    TaskPriority,
    TaskRecurrence,
    TaskReminder,
    TaskReviewStatus,
    TaskStatus,
    _utcnow_naive,
)
from tasks.schemas import (
    ActivityOut,
    AssigneeSummaryOut,
    AttachmentCreate,
    AttachmentOut,
    ChecklistImportBody,
    ChecklistItemCreate,
    ChecklistItemOut,
    ChecklistItemUpdate,
    ChecklistTemplateCreate,
    ChecklistTemplateOut,
    ChecklistTemplateUpdate,
    CommentCreate,
    ReminderOut,
    ReviewBody,
    SendForReviewOut,
    TaskCreate,
    TaskDetailOut,
    TaskListItemOut,
    TaskListOut,
    TaskPersonOut,
    TaskProjectOut,
    TaskStatusCreate,
    TaskStatusOut,
    TaskStatusUpdate,
    TaskSummaryOut,
    TaskUpdate,
)
from tasks.service import is_overdue, next_due_at

router = APIRouter(prefix="/tasks", tags=["tasks"])

_tasks_user = Depends(require_any_module("tasks", "tasks-admin"))
_tasks_admin = Depends(require_module("tasks-admin"))

_PATCHABLE = (
    "title",
    "description",
    "assignee_id",
    "reviewer_id",
    "status_id",
    "priority",
    "rank",
    "due_at",
    "recurrence",
    "project_id",
    # review_status is server-managed (send-for-review / review / Done rules)
)
_REVIEWER_ONLY_FIELDS = frozenset({"status_id"})


def _status_is_completion(st: Optional[TaskStatus]) -> bool:
    if st is None:
        return False
    return bool(st.is_done or st.automation == TaskAutomation.COMPLETION)


def _can_send_for_checking(user, task: Task) -> bool:
    """Assignee or creator may send; the reviewer never can."""
    if not task.reviewer_id:
        return False
    uid = user.id
    if uid == task.reviewer_id:
        return False
    return uid == task.assignee_id or uid == task.created_by


async def _apply_send_for_checking(
    session: AsyncSession, task: Task, *, actor_id: str
) -> None:
    if not task.reviewer_id:
        raise HTTPException(status_code=400, detail="Task has no reviewer")
    if task.reviewer_id == task.assignee_id:
        raise HTTPException(
            status_code=400, detail="Reviewer must differ from assignee"
        )
    if task.review_status == TaskReviewStatus.SENT:
        return
    task.review_status = TaskReviewStatus.SENT
    await _add_activity(
        session,
        task_id=task.id,
        actor_id=actor_id,
        type=TaskActivityType.REVIEW_SENT,
        to_value=TaskReviewStatus.SENT.value,
    )
    try:
        from notifications.service import notify

        await notify(
            session,
            task.reviewer_id,
            "Waiting for your check",
            f"{task.code}: {task.title}",
            link_type="task",
            link_id=task.code or task.id,
            actor_id=actor_id,
        )
    except Exception:
        pass


def _touch(row) -> None:
    row.updated_at = _utcnow_naive()


def _as_str(val) -> Optional[str]:
    if val is None:
        return None
    if hasattr(val, "value"):
        return str(val.value)
    return str(val)


async def _is_tasks_admin(session: AsyncSession, user) -> bool:
    return await user_has_module(session, user, "tasks-admin")


async def _direct_report_staff_ids(
    session: AsyncSession, manager_staff_id: str
) -> List[str]:
    from server import Staff

    result = await session.execute(
        select(Staff.id).where(Staff.reports_to_staff_id == manager_staff_id)
    )
    return [row[0] for row in result.all()]


async def _user_ids_for_staff(
    session: AsyncSession, staff_ids: List[str]
) -> List[str]:
    if not staff_ids:
        return []
    from server import User

    result = await session.execute(
        select(User.id).where(User.linked_staff_id.in_(staff_ids))
    )
    return [row[0] for row in result.all()]


async def _report_assignee_user_ids(session: AsyncSession, manager_user) -> List[str]:
    linked = getattr(manager_user, "linked_staff_id", None)
    if not linked:
        return []
    staff_ids = await _direct_report_staff_ids(session, linked)
    return await _user_ids_for_staff(session, staff_ids)


async def _is_manager_of_assignee(
    session: AsyncSession, manager_user, assignee_user_id: str
) -> bool:
    linked = getattr(manager_user, "linked_staff_id", None)
    if not linked:
        return False
    from server import Staff, User

    assignee = await session.get(User, assignee_user_id)
    if assignee is None or not assignee.linked_staff_id:
        return False
    staff = await session.get(Staff, assignee.linked_staff_id)
    return bool(staff and staff.reports_to_staff_id == linked)


async def _user_name_map(session: AsyncSession, user_ids: Set[str]) -> Dict[str, str]:
    if not user_ids:
        return {}
    from server import User

    result = await session.execute(select(User).where(User.id.in_(list(user_ids))))
    return {u.id: (u.full_name or u.username) for u in result.scalars().all()}


async def _status_map(session: AsyncSession) -> Dict[str, TaskStatus]:
    result = await session.execute(select(TaskStatus))
    return {s.id: s for s in result.scalars().all()}


async def _creation_status(session: AsyncSession) -> TaskStatus:
    result = await session.execute(
        select(TaskStatus)
        .where(TaskStatus.automation == TaskAutomation.CREATION)
        .order_by(TaskStatus.sort_order)
        .limit(1)
    )
    row = result.scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=500, detail="No CREATION task status configured")
    return row


async def _completion_status(session: AsyncSession) -> TaskStatus:
    result = await session.execute(
        select(TaskStatus)
        .where(TaskStatus.automation == TaskAutomation.COMPLETION)
        .order_by(TaskStatus.sort_order)
        .limit(1)
    )
    row = result.scalar_one_or_none()
    if row is None:
        raise HTTPException(
            status_code=500, detail="No COMPLETION task status configured"
        )
    return row


async def _in_progress_status(session: AsyncSession) -> TaskStatus:
    result = await session.execute(
        select(TaskStatus)
        .where(TaskStatus.name.in_(("Doing", "In-Progress")))
        .order_by(TaskStatus.sort_order)
        .limit(1)
    )
    row = result.scalar_one_or_none()
    if row is not None:
        return row
    result = await session.execute(
        select(TaskStatus)
        .where(
            TaskStatus.automation == TaskAutomation.NONE,
            TaskStatus.is_done.is_(False),
        )
        .order_by(TaskStatus.sort_order)
        .limit(1)
    )
    row = result.scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=500, detail="No Doing status configured")
    return row


async def _next_task_code(session: AsyncSession) -> str:
    result = await session.execute(
        text("SELECT 'AEM-' || nextval('task_code_seq')::text")
    )
    return result.scalar_one()


async def _add_activity(
    session: AsyncSession,
    *,
    task_id: str,
    actor_id: str,
    type: TaskActivityType,
    field: Optional[str] = None,
    from_value: Optional[str] = None,
    to_value: Optional[str] = None,
    comment_text: Optional[str] = None,
    attachment_url: Optional[str] = None,
) -> TaskActivity:
    row = TaskActivity(
        id=str(uuid.uuid4()),
        task_id=task_id,
        actor_id=actor_id,
        type=type,
        field=field,
        from_value=from_value,
        to_value=to_value,
        comment_text=comment_text,
        attachment_url=attachment_url,
        created_at=_utcnow_naive(),
    )
    session.add(row)
    return row


async def _can_view_task(session: AsyncSession, user, task: Task) -> bool:
    if await _is_tasks_admin(session, user):
        return True
    uid = user.id
    if task.assignee_id == uid or task.created_by == uid or task.reviewer_id == uid:
        return True
    return await _is_manager_of_assignee(session, user, task.assignee_id)


async def _edit_role(
    session: AsyncSession, user, task: Task
) -> Tuple[bool, bool]:
    """Return (full_edit, status_only)."""
    if await _is_tasks_admin(session, user):
        return True, False
    uid = user.id
    if task.assignee_id == uid or task.created_by == uid:
        return True, False
    if await _is_manager_of_assignee(session, user, task.assignee_id):
        return True, False
    if task.reviewer_id == uid:
        return False, True
    return False, False


async def _require_full_edit(session: AsyncSession, user, task: Task) -> None:
    full, _ = await _edit_role(session, user, task)
    if not full:
        raise HTTPException(status_code=403, detail="Not enough permissions")


async def _require_any_edit(session: AsyncSession, user, task: Task) -> Tuple[bool, bool]:
    full, status_only = await _edit_role(session, user, task)
    if not full and not status_only:
        raise HTTPException(status_code=403, detail="Not enough permissions")
    return full, status_only


async def _get_task_or_404(
    session: AsyncSession, task_id: str, ctx: HiddenCtx
) -> Task:
    """A task of a hidden project does not exist."""
    return await get_visible_row(session, Task, task_id, ctx, "Task not found")


def _ist_day_start_utc(day: DateOnly) -> datetime:
    start_ist = datetime.combine(day, time.min, tzinfo=IST)
    return start_ist.astimezone(UTC).replace(tzinfo=None)


def _ist_day_end_exclusive_utc(day: DateOnly) -> datetime:
    start_ist = datetime.combine(day, time.min, tzinfo=IST) + timedelta(days=1)
    return start_ist.astimezone(UTC).replace(tzinfo=None)


def _parse_due_bound(value: Optional[str], *, end: bool) -> Optional[datetime]:
    if not value:
        return None
    raw = value.strip()
    if len(raw) <= 10:
        day = DateOnly.fromisoformat(raw)
        return _ist_day_end_exclusive_utc(day) if end else _ist_day_start_utc(day)
    dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    if dt.tzinfo is not None:
        dt = dt.astimezone(UTC).replace(tzinfo=None)
    return dt


def _as_naive_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(UTC).replace(tzinfo=None)
    return dt


async def _checklist_counts(
    session: AsyncSession, task_ids: List[str]
) -> Dict[str, Tuple[int, int]]:
    """Return {task_id: (total, done)} via one grouped query."""
    if not task_ids:
        return {}
    result = await session.execute(
        select(
            TaskChecklistItem.task_id,
            func.count().label("total"),
            func.coalesce(
                func.sum(
                    case((TaskChecklistItem.is_done.is_(True), 1), else_=0)
                ),
                0,
            ).label("done"),
        )
        .where(TaskChecklistItem.task_id.in_(task_ids))
        .group_by(TaskChecklistItem.task_id)
    )
    out: Dict[str, Tuple[int, int]] = {}
    for task_id, total, done in result.all():
        out[task_id] = (int(total or 0), int(done or 0))
    return out


async def _replace_reminders(
    session: AsyncSession,
    task_id: str,
    reminders: Optional[List[datetime]],
) -> None:
    """Replace all reminder rows when reminders is not None (incl. empty list)."""
    if reminders is None:
        return
    existing = await session.execute(
        select(TaskReminder).where(TaskReminder.task_id == task_id)
    )
    for row in existing.scalars().all():
        await session.delete(row)
    await session.flush()
    for dt in reminders:
        naive = _as_naive_utc(dt)
        if naive is None:
            continue
        session.add(
            TaskReminder(
                id=str(uuid.uuid4()),
                task_id=task_id,
                remind_at=naive,
                sent_at=None,
            )
        )


def _list_item(
    task: Task,
    *,
    names: Dict[str, str],
    statuses: Dict[str, TaskStatus],
    now: datetime,
    checklist_total: int = 0,
    checklist_done: int = 0,
) -> TaskListItemOut:
    st = statuses.get(task.status_id)
    return TaskListItemOut(
        id=task.id,
        code=task.code,
        title=task.title,
        description=task.description,
        assignee_id=task.assignee_id,
        assignee_name=names.get(task.assignee_id),
        reviewer_id=task.reviewer_id,
        reviewer_name=names.get(task.reviewer_id) if task.reviewer_id else None,
        created_by=task.created_by,
        created_by_name=names.get(task.created_by),
        status_id=task.status_id,
        status_name=st.name if st else None,
        status_colour=st.colour if st else None,
        status_is_done=st.is_done if st else None,
        priority=task.priority,
        rank=task.rank,
        due_at=task.due_at,
        recurrence=task.recurrence,
        parent_recurring_id=task.parent_recurring_id,
        project_id=task.project_id,
        review_status=task.review_status,
        completed_at=task.completed_at,
        created_at=task.created_at,
        updated_at=task.updated_at,
        overdue=is_overdue(
            due_at=task.due_at, now=now, completed_at=task.completed_at
        ),
        checklist_total=checklist_total,
        checklist_done=checklist_done,
    )


async def _apply_completion_side_effects(
    session: AsyncSession,
    task: Task,
    *,
    actor_id: str,
    new_status: TaskStatus,
    old_status: Optional[TaskStatus],
) -> Optional[Task]:
    """Set/clear completed_at; spawn next recurring instance when newly completed."""
    was_done = _status_is_completion(old_status)
    now_done = _status_is_completion(new_status)
    spawned: Optional[Task] = None

    if now_done and not was_done:
        if task.completed_at is None:
            task.completed_at = _utcnow_naive()
        spawned = await _spawn_recurrence(session, task, actor_id=actor_id)
    elif was_done and not now_done:
        task.completed_at = None
        # Re-opening clears check badge (RETURNED / APPROVED / SENT → NONE)
        if task.review_status != TaskReviewStatus.NONE:
            old_rs = task.review_status
            task.review_status = TaskReviewStatus.NONE
            await _add_activity(
                session,
                task_id=task.id,
                actor_id=actor_id,
                type=TaskActivityType.FIELD_CHANGED,
                field="review_status",
                from_value=old_rs.value if hasattr(old_rs, "value") else str(old_rs),
                to_value=TaskReviewStatus.NONE.value,
            )

    return spawned


async def _spawn_recurrence(
    session: AsyncSession, task: Task, *, actor_id: str
) -> Optional[Task]:
    if task.recurrence == TaskRecurrence.NONE:
        return None
    existing = await session.execute(
        select(Task.id).where(Task.parent_recurring_id == task.id).limit(1)
    )
    if existing.scalar_one_or_none() is not None:
        return None

    creation = await _creation_status(session)
    new_due = next_due_at(task.due_at, task.recurrence)
    code = await _next_task_code(session)
    now = _utcnow_naive()
    child = Task(
        id=str(uuid.uuid4()),
        code=code,
        title=task.title,
        description=task.description,
        assignee_id=task.assignee_id,
        reviewer_id=task.reviewer_id,
        created_by=task.created_by,
        status_id=creation.id,
        priority=task.priority,
        rank=task.rank,
        due_at=new_due,
        recurrence=task.recurrence,
        parent_recurring_id=task.id,
        project_id=task.project_id,
        review_status=TaskReviewStatus.NONE,
        completed_at=None,
        created_at=now,
        updated_at=now,
    )
    session.add(child)
    await session.flush()

    items = await session.execute(
        select(TaskChecklistItem)
        .where(TaskChecklistItem.task_id == task.id)
        .order_by(TaskChecklistItem.sort_order)
    )
    for it in items.scalars().all():
        session.add(
            TaskChecklistItem(
                id=str(uuid.uuid4()),
                task_id=child.id,
                text=it.text,
                sort_order=it.sort_order,
                is_done=False,
                done_by=None,
                done_at=None,
            )
        )

    await _add_activity(
        session,
        task_id=child.id,
        actor_id=actor_id,
        type=TaskActivityType.CREATED,
        comment_text=f"Recurring from {task.code}",
    )
    return child


# ---------------------------------------------------------------------------
# Health / summary / list (static paths before /{id})
# ---------------------------------------------------------------------------


@router.get(
    "/health",
    dependencies=[_tasks_user],
)
async def tasks_health(current_user=Depends(get_current_user)):
    return {"module": "tasks", "ok": True}


@router.get(
    "/summary",
    response_model=TaskSummaryOut,
    dependencies=[_tasks_user],
)
async def tasks_summary(
    from_date: DateOnly = Query(..., alias="from"),
    to_date: DateOnly = Query(..., alias="to"),
    scope: str = Query(default="my"),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    if to_date < from_date:
        raise HTTPException(status_code=400, detail="'to' must be on or after 'from'")
    scope = (scope or "my").strip().lower()
    tasks = await _scoped_tasks(session, current_user, scope, ctx)
    start = _ist_day_start_utc(from_date)
    end = _ist_day_end_exclusive_utc(to_date)
    now = _utcnow_naive()

    filtered: List[Task] = []
    for t in tasks:
        in_due = t.due_at is not None and start <= t.due_at < end
        in_created = t.due_at is None and start <= t.created_at < end
        in_completed = (
            t.completed_at is not None and start <= t.completed_at < end
        )
        if in_due or in_created or in_completed:
            filtered.append(t)

    total = len(filtered)
    completed = sum(1 for t in filtered if t.completed_at is not None)
    pending = total - completed
    overdue = sum(
        1
        for t in filtered
        if is_overdue(due_at=t.due_at, now=now, completed_at=t.completed_at)
    )

    by_a: Dict[str, dict] = {}
    for t in filtered:
        bucket = by_a.setdefault(
            t.assignee_id,
            {"total": 0, "overdue": 0, "done": 0, "pending": 0},
        )
        bucket["total"] += 1
        if t.completed_at is not None:
            bucket["done"] += 1
        else:
            bucket["pending"] += 1
            if is_overdue(due_at=t.due_at, now=now, completed_at=t.completed_at):
                bucket["overdue"] += 1

    names = await _user_name_map(session, set(by_a.keys()))
    return TaskSummaryOut(
        total=total,
        pending=pending,
        overdue=overdue,
        completed=completed,
        by_assignee=[
            AssigneeSummaryOut(
                assignee_id=aid,
                assignee_name=names.get(aid),
                total=b["total"],
                overdue=b["overdue"],
                done=b["done"],
                pending=b["pending"],
            )
            for aid, b in sorted(by_a.items(), key=lambda x: names.get(x[0]) or x[0])
        ],
    )


async def _scoped_tasks(
    session: AsyncSession, current_user, scope: str, ctx: HiddenCtx
) -> List[Task]:
    scope = (scope or "my").strip().lower()
    is_admin = await _is_tasks_admin(session, current_user)
    stmt = select(Task).where(visible_link_clause(Task.project_id, ctx))

    if scope == "all":
        if not is_admin:
            raise HTTPException(status_code=403, detail="Not enough permissions")
    elif scope == "my":
        # Assigned to me
        stmt = stmt.where(Task.assignee_id == current_user.id)
    elif scope == "created":
        # Created by me, assigned to someone else
        stmt = stmt.where(
            Task.created_by == current_user.id,
            Task.assignee_id != current_user.id,
        )
    elif scope == "reviews":
        stmt = stmt.where(
            Task.reviewer_id == current_user.id,
            Task.review_status == TaskReviewStatus.SENT,
        )
    elif scope == "team":
        assignee_ids = await _report_assignee_user_ids(session, current_user)
        if not assignee_ids:
            return []
        stmt = stmt.where(Task.assignee_id.in_(assignee_ids))
    else:
        raise HTTPException(
            status_code=400,
            detail="Invalid scope. Use my, created, reviews, team, or all",
        )

    result = await session.execute(stmt)
    return list(result.scalars().all())


@router.get(
    "",
    response_model=TaskListOut,
    dependencies=[_tasks_user],
)
async def list_tasks(
    scope: str = Query(default="my"),
    status_id: Optional[str] = None,
    status_not: Optional[str] = None,
    assignee_id: Optional[str] = None,
    project_id: Optional[str] = None,
    priority: Optional[TaskPriority] = None,
    due_from: Optional[str] = None,
    due_to: Optional[str] = None,
    overdue: Optional[bool] = None,
    q: Optional[str] = None,
    sort: Optional[str] = Query(default="created_at"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=200),
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    scope = (scope or "my").strip().lower()
    is_admin = await _is_tasks_admin(session, current_user)
    now = _utcnow_naive()

    conditions = [visible_link_clause(Task.project_id, ctx)]
    if scope == "all":
        if not is_admin:
            raise HTTPException(status_code=403, detail="Not enough permissions")
    elif scope == "my":
        # Assigned to me
        conditions.append(Task.assignee_id == current_user.id)
    elif scope == "created":
        # Created by me, assigned to someone else
        conditions.append(Task.created_by == current_user.id)
        conditions.append(Task.assignee_id != current_user.id)
    elif scope == "reviews":
        conditions.append(Task.reviewer_id == current_user.id)
        conditions.append(Task.review_status == TaskReviewStatus.SENT)
    elif scope == "team":
        assignee_ids = await _report_assignee_user_ids(session, current_user)
        if not assignee_ids:
            return TaskListOut(items=[], total=0, page=page, page_size=page_size)
        conditions.append(Task.assignee_id.in_(assignee_ids))
    else:
        raise HTTPException(
            status_code=400,
            detail="Invalid scope. Use my, created, reviews, team, or all",
        )

    if status_id:
        conditions.append(Task.status_id == status_id)
    if status_not:
        conditions.append(Task.status_id != status_not)
    if assignee_id:
        conditions.append(Task.assignee_id == assignee_id)
    if project_id:
        conditions.append(Task.project_id == project_id)
    if priority is not None:
        conditions.append(Task.priority == priority)

    due_from_dt = _parse_due_bound(due_from, end=False)
    due_to_dt = _parse_due_bound(due_to, end=True)
    if due_from_dt is not None:
        conditions.append(Task.due_at >= due_from_dt)
    if due_to_dt is not None:
        conditions.append(Task.due_at < due_to_dt)

    if overdue is True:
        conditions.append(Task.completed_at.is_(None))
        conditions.append(Task.due_at.is_not(None))
        conditions.append(Task.due_at < now)
    elif overdue is False:
        conditions.append(
            or_(
                Task.completed_at.is_not(None),
                Task.due_at.is_(None),
                Task.due_at >= now,
            )
        )

    if q and q.strip():
        like = f"%{q.strip()}%"
        conditions.append(or_(Task.title.ilike(like), Task.code.ilike(like)))

    where_clause = and_(*conditions) if conditions else True

    count_stmt = select(func.count()).select_from(Task).where(where_clause)
    total = (await session.execute(count_stmt)).scalar() or 0

    sort_key = (sort or "created_at").strip().lower()
    if sort_key == "due_at":
        order = Task.due_at.asc().nulls_last()
    elif sort_key == "rank":
        order = Task.rank.asc()
    elif sort_key == "priority":
        order = case(
            (Task.priority == TaskPriority.CRITICAL, 0),
            (Task.priority == TaskPriority.HIGH, 1),
            (Task.priority == TaskPriority.MEDIUM, 2),
            (Task.priority == TaskPriority.LOW, 3),
            else_=9,
        ).asc()
    else:
        order = Task.created_at.desc()

    stmt = (
        select(Task)
        .where(where_clause)
        .order_by(order, Task.id.asc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    rows = list((await session.execute(stmt)).scalars().all())

    user_ids: Set[str] = set()
    for t in rows:
        user_ids.add(t.assignee_id)
        user_ids.add(t.created_by)
        if t.reviewer_id:
            user_ids.add(t.reviewer_id)
    names = await _user_name_map(session, user_ids)
    statuses = await _status_map(session)
    counts = await _checklist_counts(session, [t.id for t in rows])
    items: List[TaskListItemOut] = []
    for t in rows:
        total_c, done_c = counts.get(t.id, (0, 0))
        item = _list_item(
            t,
            names=names,
            statuses=statuses,
            now=now,
            checklist_total=total_c,
            checklist_done=done_c,
        )
        # Re-validate from dump so computed fields are never dropped as "unset".
        items.append(TaskListItemOut.model_validate(item.model_dump()))
    return TaskListOut(items=items, total=total, page=page, page_size=page_size)


# ---------------------------------------------------------------------------
# People / projects pickers (tasks module)
# ---------------------------------------------------------------------------


@router.get(
    "/people",
    response_model=List[TaskPersonOut],
    dependencies=[_tasks_user],
)
async def list_task_people(session: AsyncSession = Depends(get_session)):
    """Active users for assignee/reviewer pickers (no emails/roles)."""
    from server import Staff, User

    result = await session.execute(
        select(User, Staff)
        .outerjoin(Staff, User.linked_staff_id == Staff.id)
        .where(
            or_(User.linked_staff_id.is_(None), Staff.is_active.is_(True))
        )
        .order_by(User.full_name, User.username)
    )
    out: List[TaskPersonOut] = []
    for user, staff in result.all():
        name = (staff.name if staff else None) or user.full_name or user.username
        out.append(
            TaskPersonOut(
                id=user.id,
                name=name,
                linked_staff_id=user.linked_staff_id,
            )
        )
    return out


@router.get(
    "/projects",
    response_model=List[TaskProjectOut],
    dependencies=[_tasks_user],
)
async def list_task_projects(session: AsyncSession = Depends(get_session), ctx: HiddenCtx = Depends(get_hidden_ctx)):
    """Active projects for task project select/filter."""
    from server import Project, ProjectStatus

    result = await session.execute(
        select(Project.id, Project.name)
        .where(Project.status == ProjectStatus.ACTIVE, visible_project_clause(ctx))
        .order_by(Project.name)
    )
    return [TaskProjectOut(id=row[0], name=row[1]) for row in result.all()]


# ---------------------------------------------------------------------------
# Statuses & checklist templates (admin + list)
# ---------------------------------------------------------------------------


@router.get(
    "/statuses",
    response_model=List[TaskStatusOut],
    dependencies=[_tasks_user],
)
async def list_statuses(session: AsyncSession = Depends(get_session)):
    result = await session.execute(
        select(TaskStatus).order_by(TaskStatus.sort_order, TaskStatus.name)
    )
    return [TaskStatusOut.model_validate(r) for r in result.scalars().all()]


@router.post(
    "/statuses",
    response_model=TaskStatusOut,
    dependencies=[_tasks_admin],
)
async def create_status(
    body: TaskStatusCreate,
    session: AsyncSession = Depends(get_session),
):
    now = _utcnow_naive()
    row = TaskStatus(
        id=str(uuid.uuid4()),
        name=body.name.strip(),
        colour=body.colour.strip(),
        sort_order=body.sort_order,
        automation=body.automation,
        is_done=body.is_done,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return TaskStatusOut.model_validate(row)


@router.patch(
    "/statuses/{status_id}",
    response_model=TaskStatusOut,
    dependencies=[_tasks_admin],
)
async def update_status(
    status_id: str,
    body: TaskStatusUpdate,
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(TaskStatus, status_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Status not found")
    data = body.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()
    if "colour" in data and data["colour"] is not None:
        data["colour"] = data["colour"].strip()
    for k, v in data.items():
        setattr(row, k, v)
    _touch(row)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return TaskStatusOut.model_validate(row)


@router.delete(
    "/statuses/{status_id}",
    dependencies=[_tasks_admin],
)
async def delete_status(
    status_id: str,
    session: AsyncSession = Depends(get_session),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    row = await session.get(TaskStatus, status_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Status not found")

    in_use = (
        await session.execute(
            select(func.count()).select_from(Task).where(Task.status_id == status_id)
        )
    ).scalar() or 0
    if in_use:
        visible = (
            await session.execute(
                select(func.count())
                .select_from(Task)
                .where(
                    Task.status_id == status_id,
                    visible_link_clause(Task.project_id, ctx),
                )
            )
        ).scalar() or 0
        detail = "Status is in use by tasks" if visible else CANNOT_DELETE
        raise HTTPException(status_code=400, detail=detail)

    if row.automation in (TaskAutomation.CREATION, TaskAutomation.COMPLETION):
        others = (
            await session.execute(
                select(func.count())
                .select_from(TaskStatus)
                .where(
                    TaskStatus.automation == row.automation,
                    TaskStatus.id != status_id,
                )
            )
        ).scalar() or 0
        if others == 0:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot delete the last {row.automation.value} status",
            )

    await session.delete(row)
    await session.commit()
    return {"ok": True}


@router.get(
    "/checklist-templates",
    response_model=List[ChecklistTemplateOut],
    dependencies=[_tasks_user],
)
async def list_checklist_templates(
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
):
    stmt = select(ChecklistTemplate).order_by(ChecklistTemplate.name)
    if not await _is_tasks_admin(session, current_user):
        stmt = stmt.where(ChecklistTemplate.is_active.is_(True))
    result = await session.execute(stmt)
    return [ChecklistTemplateOut.model_validate(r) for r in result.scalars().all()]


@router.post(
    "/checklist-templates",
    response_model=ChecklistTemplateOut,
    dependencies=[_tasks_admin],
)
async def create_checklist_template(
    body: ChecklistTemplateCreate,
    session: AsyncSession = Depends(get_session),
):
    row = ChecklistTemplate(
        id=str(uuid.uuid4()),
        name=body.name.strip(),
        items=list(body.items or []),
        is_active=body.is_active,
        created_at=_utcnow_naive(),
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return ChecklistTemplateOut.model_validate(row)


@router.patch(
    "/checklist-templates/{template_id}",
    response_model=ChecklistTemplateOut,
    dependencies=[_tasks_admin],
)
async def update_checklist_template(
    template_id: str,
    body: ChecklistTemplateUpdate,
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(ChecklistTemplate, template_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Template not found")
    data = body.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        data["name"] = data["name"].strip()
    for k, v in data.items():
        setattr(row, k, v)
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return ChecklistTemplateOut.model_validate(row)


@router.delete(
    "/checklist-templates/{template_id}",
    dependencies=[_tasks_admin],
)
async def delete_checklist_template(
    template_id: str,
    session: AsyncSession = Depends(get_session),
):
    row = await session.get(ChecklistTemplate, template_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Template not found")
    await session.delete(row)
    await session.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Task CRUD
# ---------------------------------------------------------------------------


@router.post(
    "",
    response_model=TaskDetailOut,
    dependencies=[_tasks_user],
)
async def create_task(
    body: TaskCreate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    from server import User

    if body.rank < 1 or body.rank > 99:
        raise HTTPException(status_code=400, detail="rank must be 1–99")

    assignee_id = body.assignee_id or current_user.id
    if await session.get(User, assignee_id) is None:
        raise HTTPException(status_code=400, detail="assignee not found")
    if body.reviewer_id:
        if await session.get(User, body.reviewer_id) is None:
            raise HTTPException(status_code=400, detail="reviewer not found")
        if body.reviewer_id == assignee_id:
            raise HTTPException(
                status_code=400, detail="Reviewer must differ from assignee"
            )

    if body.status_id:
        status = await session.get(TaskStatus, body.status_id)
        if status is None:
            raise HTTPException(status_code=400, detail="status not found")
    else:
        status = await _creation_status(session)

    if body.project_id:
        await ensure_project_visible(session, body.project_id, ctx)

    now = _utcnow_naive()
    code = await _next_task_code(session)
    due_at = body.due_at
    if due_at is not None and due_at.tzinfo is not None:
        due_at = due_at.astimezone(UTC).replace(tzinfo=None)

    task = Task(
        id=str(uuid.uuid4()),
        code=code,
        title=body.title.strip(),
        description=body.description,
        assignee_id=assignee_id,
        reviewer_id=body.reviewer_id,
        created_by=current_user.id,
        status_id=status.id,
        priority=body.priority,
        rank=body.rank,
        due_at=due_at,
        recurrence=body.recurrence,
        parent_recurring_id=None,
        project_id=body.project_id,
        review_status=TaskReviewStatus.NONE,
        completed_at=None,
        created_at=now,
        updated_at=now,
    )
    if status.automation == TaskAutomation.COMPLETION or status.is_done:
        task.completed_at = now

    session.add(task)
    await session.flush()
    await _replace_reminders(session, task.id, body.reminders)
    await _add_activity(
        session,
        task_id=task.id,
        actor_id=current_user.id,
        type=TaskActivityType.CREATED,
    )
    if task.completed_at:
        await _spawn_recurrence(session, task, actor_id=current_user.id)

    try:
        from notifications.service import notify

        await notify(
            session,
            assignee_id,
            "Assigned to you",
            f"{task.code}: {task.title}",
            link_type="task",
            link_id=task.code or task.id,
            actor_id=current_user.id,
        )
    except Exception:
        pass

    await session.commit()
    return await _task_detail(session, task.id, ctx)


@router.get(
    "/{task_id}",
    response_model=TaskDetailOut,
    dependencies=[_tasks_user],
)
async def get_task(
    task_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    if not await _can_view_task(session, current_user, task):
        raise HTTPException(status_code=403, detail="Not enough permissions")
    return await _task_detail(session, task_id, ctx)


@router.patch(
    "/{task_id}",
    response_model=TaskDetailOut,
    dependencies=[_tasks_user],
)
async def update_task(
    task_id: str,
    body: TaskUpdate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    from server import User

    task = await _get_task_or_404(session, task_id, ctx)
    full, status_only = await _require_any_edit(session, current_user, task)
    data = body.model_dump(exclude_unset=True)
    reminders_set = "reminders" in data
    reminders_val = data.pop("reminders", None) if reminders_set else None
    # Clients cannot set review_status directly
    data.pop("review_status", None)

    if status_only and not full:
        disallowed = set(data.keys()) - _REVIEWER_ONLY_FIELDS
        if reminders_set:
            disallowed.add("reminders")
        if disallowed:
            raise HTTPException(
                status_code=403,
                detail="Reviewer may only change status",
            )

    statuses = await _status_map(session)
    old_status = statuses.get(task.status_id)

    if "assignee_id" in data and data["assignee_id"]:
        if await session.get(User, data["assignee_id"]) is None:
            raise HTTPException(status_code=400, detail="assignee not found")
    if "reviewer_id" in data and data["reviewer_id"]:
        if await session.get(User, data["reviewer_id"]) is None:
            raise HTTPException(status_code=400, detail="reviewer not found")
    if "status_id" in data and data["status_id"]:
        if data["status_id"] not in statuses:
            raise HTTPException(status_code=400, detail="status not found")
    if "project_id" in data and data["project_id"]:
        await ensure_project_visible(session, data["project_id"], ctx)
    if "due_at" in data and data["due_at"] is not None:
        due = data["due_at"]
        if isinstance(due, datetime) and due.tzinfo is not None:
            data["due_at"] = due.astimezone(UTC).replace(tzinfo=None)

    reviewer_id = data.get("reviewer_id", task.reviewer_id)
    assignee_id = data.get("assignee_id", task.assignee_id)
    if reviewer_id and reviewer_id == assignee_id:
        raise HTTPException(
            status_code=400, detail="Reviewer must differ from assignee"
        )

    # Handle Done / reopen rules before applying status (may convert to send-for-checking).
    pending_status_id = data.pop("status_id", None) if "status_id" in data else None
    converted_to_checking = False

    if pending_status_id is not None and pending_status_id != task.status_id:
        new_status = statuses.get(pending_status_id)
        if new_status is None:
            raise HTTPException(status_code=400, detail="status not found")
        was_done = _status_is_completion(old_status)
        now_done = _status_is_completion(new_status)
        effective_reviewer = reviewer_id  # after assignee/reviewer field validation

        if now_done and not was_done and effective_reviewer:
            is_admin = await _is_tasks_admin(session, current_user)
            if is_admin:
                # Admin Done counts as approval (activity added after status apply)
                data["status_id"] = pending_status_id
            elif current_user.id == effective_reviewer:
                raise HTTPException(
                    status_code=403,
                    detail="Use Approve to mark this done — you are the checker",
                )
            elif (
                current_user.id != effective_reviewer
                and (
                    current_user.id == assignee_id
                    or current_user.id == task.created_by
                )
            ):
                # Assignee/creator: convert Done → send for checking
                converted_to_checking = True
            else:
                raise HTTPException(
                    status_code=403,
                    detail="This task needs checking before it can be marked done",
                )
        else:
            data["status_id"] = pending_status_id

    admin_approved = False
    if (
        pending_status_id is not None
        and not converted_to_checking
        and "status_id" in data
    ):
        new_status = statuses.get(data["status_id"])
        if (
            new_status
            and _status_is_completion(new_status)
            and not _status_is_completion(old_status)
            and reviewer_id
            and await _is_tasks_admin(session, current_user)
        ):
            admin_approved = True

    for field, new_val in data.items():
        if field not in _PATCHABLE:
            continue
        old_val = getattr(task, field)
        if _as_str(old_val) == _as_str(new_val):
            continue
        setattr(task, field, new_val)

        if field == "assignee_id":
            await _add_activity(
                session,
                task_id=task.id,
                actor_id=current_user.id,
                type=TaskActivityType.ASSIGNED,
                field=field,
                from_value=_as_str(old_val),
                to_value=_as_str(new_val),
            )
            try:
                from notifications.service import notify

                await notify(
                    session,
                    new_val,
                    "Assigned to you",
                    f"{task.code}: {task.title}",
                    link_type="task",
                    link_id=task.code or task.id,
                    actor_id=current_user.id,
                )
            except Exception:
                pass
        elif field == "status_id":
            await _add_activity(
                session,
                task_id=task.id,
                actor_id=current_user.id,
                type=TaskActivityType.STATUS_CHANGED,
                field=field,
                from_value=_as_str(old_val),
                to_value=_as_str(new_val),
            )
        else:
            await _add_activity(
                session,
                task_id=task.id,
                actor_id=current_user.id,
                type=TaskActivityType.FIELD_CHANGED,
                field=field,
                from_value=_as_str(old_val),
                to_value=_as_str(new_val),
            )

    if converted_to_checking:
        # Re-check with possibly updated assignee/reviewer
        if not _can_send_for_checking(current_user, task):
            raise HTTPException(
                status_code=403,
                detail="Only the person assigned or who created it can send for checking",
            )
        await _apply_send_for_checking(
            session, task, actor_id=current_user.id
        )
        _touch(task)
        session.add(task)
        await session.commit()
        return await _task_detail(session, task.id, ctx)

    if admin_approved:
        old_rs = task.review_status
        task.review_status = TaskReviewStatus.APPROVED
        await _add_activity(
            session,
            task_id=task.id,
            actor_id=current_user.id,
            type=TaskActivityType.REVIEW_DECIDED,
            field="review_status",
            from_value=old_rs.value if hasattr(old_rs, "value") else str(old_rs),
            to_value=TaskReviewStatus.APPROVED.value,
            comment_text="approved by admin",
        )
        try:
            from notifications.service import notify

            await notify(
                session,
                task.assignee_id,
                "Checked and approved",
                f"{task.code}: {task.title}",
                link_type="task",
                link_id=task.code or task.id,
                actor_id=current_user.id,
            )
        except Exception:
            pass

    if "status_id" in data:
        new_status = statuses.get(task.status_id)
        if new_status is not None:
            await _apply_completion_side_effects(
                session,
                task,
                actor_id=current_user.id,
                new_status=new_status,
                old_status=old_status,
            )

    if reminders_set:
        await _replace_reminders(session, task.id, reminders_val or [])

    _touch(task)
    session.add(task)
    await session.commit()
    return await _task_detail(session, task.id, ctx)


@router.delete(
    "/{task_id}",
    dependencies=[_tasks_user],
)
async def delete_task(
    task_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    is_admin = await _is_tasks_admin(session, current_user)
    if task.created_by != current_user.id and not is_admin:
        raise HTTPException(status_code=403, detail="Not enough permissions")
    # Detach recurring children so the self-FK does not block delete.
    children = list(
        (
            await session.execute(
                select(Task).where(Task.parent_recurring_id == task_id)
            )
        )
        .scalars()
        .all()
    )
    for child in children:
        child.parent_recurring_id = None
        session.add(child)
    await session.flush()
    await session.delete(task)
    await session.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Checklist / attachments / comments / review
# ---------------------------------------------------------------------------


@router.post(
    "/{task_id}/checklist",
    response_model=ChecklistItemOut,
    dependencies=[_tasks_user],
)
async def add_checklist_item(
    task_id: str,
    body: ChecklistItemCreate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    await _require_full_edit(session, current_user, task)

    if body.sort_order is None:
        mx = (
            await session.execute(
                select(func.coalesce(func.max(TaskChecklistItem.sort_order), 0)).where(
                    TaskChecklistItem.task_id == task_id
                )
            )
        ).scalar() or 0
        sort_order = int(mx) + 1
    else:
        sort_order = body.sort_order

    item = TaskChecklistItem(
        id=str(uuid.uuid4()),
        task_id=task_id,
        text=body.text.strip(),
        sort_order=sort_order,
        is_done=False,
    )
    session.add(item)
    await _add_activity(
        session,
        task_id=task_id,
        actor_id=current_user.id,
        type=TaskActivityType.CHECKLIST,
        field="add",
        to_value=item.text,
    )
    _touch(task)
    session.add(task)
    await session.commit()
    await session.refresh(item)
    return ChecklistItemOut.model_validate(item)


@router.patch(
    "/{task_id}/checklist/{item_id}",
    response_model=ChecklistItemOut,
    dependencies=[_tasks_user],
)
async def update_checklist_item(
    task_id: str,
    item_id: str,
    body: ChecklistItemUpdate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    await _require_full_edit(session, current_user, task)
    item = await session.get(TaskChecklistItem, item_id)
    if item is None or item.task_id != task_id:
        raise HTTPException(status_code=404, detail="Checklist item not found")

    data = body.model_dump(exclude_unset=True)
    if "text" in data and data["text"] is not None:
        item.text = data["text"].strip()
    if "sort_order" in data and data["sort_order"] is not None:
        item.sort_order = data["sort_order"]
    if "is_done" in data and data["is_done"] is not None:
        if data["is_done"] and not item.is_done:
            item.is_done = True
            item.done_by = current_user.id
            item.done_at = _utcnow_naive()
        elif not data["is_done"] and item.is_done:
            item.is_done = False
            item.done_by = None
            item.done_at = None

    session.add(item)
    await _add_activity(
        session,
        task_id=task_id,
        actor_id=current_user.id,
        type=TaskActivityType.CHECKLIST,
        field="update",
        to_value=item.text,
        comment_text=f"is_done={item.is_done}",
    )
    _touch(task)
    session.add(task)
    await session.commit()
    await session.refresh(item)
    names = await _user_name_map(
        session, {item.done_by} if item.done_by else set()
    )
    out = ChecklistItemOut.model_validate(item)
    out.done_by_name = names.get(item.done_by) if item.done_by else None
    return out


@router.delete(
    "/{task_id}/checklist/{item_id}",
    dependencies=[_tasks_user],
)
async def delete_checklist_item(
    task_id: str,
    item_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    await _require_full_edit(session, current_user, task)
    item = await session.get(TaskChecklistItem, item_id)
    if item is None or item.task_id != task_id:
        raise HTTPException(status_code=404, detail="Checklist item not found")
    text = item.text
    await session.delete(item)
    await _add_activity(
        session,
        task_id=task_id,
        actor_id=current_user.id,
        type=TaskActivityType.CHECKLIST,
        field="delete",
        from_value=text,
    )
    _touch(task)
    session.add(task)
    await session.commit()
    return {"ok": True}


@router.post(
    "/{task_id}/checklist/import",
    response_model=List[ChecklistItemOut],
    dependencies=[_tasks_user],
)
async def import_checklist(
    task_id: str,
    body: ChecklistImportBody,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    await _require_full_edit(session, current_user, task)
    tmpl = await session.get(ChecklistTemplate, body.template_id)
    if tmpl is None or not tmpl.is_active:
        raise HTTPException(status_code=404, detail="Template not found")

    mx = (
        await session.execute(
            select(func.coalesce(func.max(TaskChecklistItem.sort_order), 0)).where(
                TaskChecklistItem.task_id == task_id
            )
        )
    ).scalar() or 0
    created: List[TaskChecklistItem] = []
    for i, text_item in enumerate(tmpl.items or []):
        row = TaskChecklistItem(
            id=str(uuid.uuid4()),
            task_id=task_id,
            text=str(text_item),
            sort_order=int(mx) + i + 1,
            is_done=False,
        )
        session.add(row)
        created.append(row)

    await _add_activity(
        session,
        task_id=task_id,
        actor_id=current_user.id,
        type=TaskActivityType.CHECKLIST,
        field="import",
        to_value=tmpl.name,
        comment_text=f"{len(created)} items",
    )
    _touch(task)
    session.add(task)
    await session.commit()
    for row in created:
        await session.refresh(row)
    return [ChecklistItemOut.model_validate(r) for r in created]


@router.post(
    "/{task_id}/attachments",
    response_model=AttachmentOut,
    dependencies=[_tasks_user],
)
async def add_attachment(
    task_id: str,
    body: AttachmentCreate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    await _require_full_edit(session, current_user, task)
    row = TaskAttachment(
        id=str(uuid.uuid4()),
        task_id=task_id,
        file_url=body.file_url,
        file_name=body.file_name,
        mime_type=body.mime_type,
        size=body.size,
        uploaded_by=current_user.id,
        created_at=_utcnow_naive(),
    )
    session.add(row)
    await _add_activity(
        session,
        task_id=task_id,
        actor_id=current_user.id,
        type=TaskActivityType.ATTACHMENT,
        field="add",
        to_value=body.file_name,
        attachment_url=body.file_url,
    )
    _touch(task)
    session.add(task)
    await session.commit()
    await session.refresh(row)
    out = AttachmentOut.model_validate(row)
    names = await _user_name_map(session, {current_user.id})
    out.uploaded_by_name = names.get(current_user.id)
    return out


@router.delete(
    "/{task_id}/attachments/{attachment_id}",
    dependencies=[_tasks_user],
)
async def delete_attachment(
    task_id: str,
    attachment_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    await _require_full_edit(session, current_user, task)
    row = await session.get(TaskAttachment, attachment_id)
    if row is None or row.task_id != task_id:
        raise HTTPException(status_code=404, detail="Attachment not found")
    name = row.file_name
    url = row.file_url
    await session.delete(row)
    await _add_activity(
        session,
        task_id=task_id,
        actor_id=current_user.id,
        type=TaskActivityType.ATTACHMENT,
        field="delete",
        from_value=name,
        attachment_url=url,
    )
    _touch(task)
    session.add(task)
    await session.commit()
    return {"ok": True}


@router.post(
    "/{task_id}/comments",
    response_model=ActivityOut,
    dependencies=[_tasks_user],
)
async def add_comment(
    task_id: str,
    body: CommentCreate,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    if not await _can_view_task(session, current_user, task):
        raise HTTPException(status_code=403, detail="Not enough permissions")
    text = (body.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Comment text required")
    row = await _add_activity(
        session,
        task_id=task_id,
        actor_id=current_user.id,
        type=TaskActivityType.COMMENT,
        comment_text=text,
        attachment_url=body.attachment_url,
    )
    _touch(task)
    session.add(task)
    try:
        from notifications.service import notify

        # Notify assignee (and creator if different) — never the commenter
        for uid in {task.assignee_id, task.created_by}:
            await notify(
                session,
                uid,
                "New comment on your task",
                f"{task.code}: {text[:120]}",
                link_type="task",
                link_id=task.code or task.id,
                actor_id=current_user.id,
            )
    except Exception:
        pass
    await session.commit()
    await session.refresh(row)
    names = await _user_name_map(session, {current_user.id})
    out = ActivityOut.model_validate(row)
    out.actor_name = names.get(current_user.id)
    return out


@router.post(
    "/{task_id}/send-for-review",
    response_model=SendForReviewOut,
    dependencies=[_tasks_user],
)
async def send_for_review(
    task_id: str,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    if not task.reviewer_id:
        raise HTTPException(status_code=400, detail="Task has no reviewer")
    if task.reviewer_id == task.assignee_id:
        raise HTTPException(
            status_code=400, detail="Reviewer must differ from assignee"
        )
    if current_user.id == task.reviewer_id:
        raise HTTPException(
            status_code=403,
            detail="The checker cannot send this for checking",
        )
    if not _can_send_for_checking(current_user, task):
        raise HTTPException(
            status_code=403,
            detail="Only the person assigned or who created it can send for checking",
        )
    await _apply_send_for_checking(session, task, actor_id=current_user.id)
    _touch(task)
    session.add(task)
    await session.commit()
    return SendForReviewOut(id=task.id, review_status=task.review_status)


@router.post(
    "/{task_id}/review",
    response_model=TaskDetailOut,
    dependencies=[_tasks_user],
)
async def review_task(
    task_id: str,
    body: ReviewBody,
    session: AsyncSession = Depends(get_session),
    current_user=Depends(get_current_user),
    ctx: HiddenCtx = Depends(get_hidden_ctx),
):
    task = await _get_task_or_404(session, task_id, ctx)
    if task.reviewer_id != current_user.id:
        raise HTTPException(status_code=403, detail="Only the reviewer may decide")
    if task.review_status != TaskReviewStatus.SENT:
        raise HTTPException(status_code=400, detail="Task is not awaiting review")
    if task.reviewer_id == task.assignee_id:
        raise HTTPException(
            status_code=400, detail="Reviewer must differ from assignee"
        )

    decision = (body.decision or "").strip().upper()
    statuses = await _status_map(session)
    old_status = statuses.get(task.status_id)

    if decision in ("APPROVE", "APPROVED"):
        completion = await _completion_status(session)
        task.status_id = completion.id
        task.review_status = TaskReviewStatus.APPROVED
        task.completed_at = _utcnow_naive()
        await _add_activity(
            session,
            task_id=task.id,
            actor_id=current_user.id,
            type=TaskActivityType.REVIEW_DECIDED,
            field="review_status",
            from_value=TaskReviewStatus.SENT.value,
            to_value=TaskReviewStatus.APPROVED.value,
            comment_text=body.comment,
        )
        await _add_activity(
            session,
            task_id=task.id,
            actor_id=current_user.id,
            type=TaskActivityType.STATUS_CHANGED,
            field="status_id",
            from_value=old_status.id if old_status else None,
            to_value=completion.id,
        )
        await _spawn_recurrence(session, task, actor_id=current_user.id)
        try:
            from notifications.service import notify

            await notify(
                session,
                task.assignee_id,
                "Checked and approved",
                f"{task.code}: {task.title}",
                link_type="task",
                link_id=task.code or task.id,
                actor_id=current_user.id,
            )
        except Exception:
            pass
    elif decision in ("RETURN", "RETURNED"):
        reason = (body.comment or "").strip()
        if not reason:
            raise HTTPException(
                status_code=400, detail="Please give a reason when sending back"
            )
        in_prog = await _in_progress_status(session)
        task.status_id = in_prog.id
        task.review_status = TaskReviewStatus.RETURNED
        task.completed_at = None
        await _add_activity(
            session,
            task_id=task.id,
            actor_id=current_user.id,
            type=TaskActivityType.REVIEW_DECIDED,
            field="review_status",
            from_value=TaskReviewStatus.SENT.value,
            to_value=TaskReviewStatus.RETURNED.value,
            comment_text=reason,
        )
        await _add_activity(
            session,
            task_id=task.id,
            actor_id=current_user.id,
            type=TaskActivityType.STATUS_CHANGED,
            field="status_id",
            from_value=old_status.id if old_status else None,
            to_value=in_prog.id,
        )
        try:
            from notifications.service import notify

            await notify(
                session,
                task.assignee_id,
                "Sent back to you",
                f"{task.code}: {reason}",
                link_type="task",
                link_id=task.code or task.id,
                actor_id=current_user.id,
            )
        except Exception:
            pass
    else:
        raise HTTPException(
            status_code=400, detail="decision must be APPROVE or RETURN"
        )

    _touch(task)
    session.add(task)
    await session.commit()
    return await _task_detail(session, task.id, ctx)


async def _task_detail(
    session: AsyncSession, task_id: str, ctx: HiddenCtx
) -> TaskDetailOut:
    task = await _get_task_or_404(session, task_id, ctx)
    now = _utcnow_naive()
    statuses = await _status_map(session)

    checklist_rows = list(
        (
            await session.execute(
                select(TaskChecklistItem)
                .where(TaskChecklistItem.task_id == task_id)
                .order_by(TaskChecklistItem.sort_order, TaskChecklistItem.id)
            )
        )
        .scalars()
        .all()
    )
    attachment_rows = list(
        (
            await session.execute(
                select(TaskAttachment)
                .where(TaskAttachment.task_id == task_id)
                .order_by(TaskAttachment.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    activity_rows = list(
        (
            await session.execute(
                select(TaskActivity)
                .where(TaskActivity.task_id == task_id)
                .order_by(TaskActivity.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    reminder_rows = list(
        (
            await session.execute(
                select(TaskReminder)
                .where(TaskReminder.task_id == task_id)
                .order_by(TaskReminder.remind_at.asc())
            )
        )
        .scalars()
        .all()
    )

    user_ids: Set[str] = {
        task.assignee_id,
        task.created_by,
        *[a.uploaded_by for a in attachment_rows],
        *[a.actor_id for a in activity_rows],
    }
    if task.reviewer_id:
        user_ids.add(task.reviewer_id)
    for c in checklist_rows:
        if c.done_by:
            user_ids.add(c.done_by)
    names = await _user_name_map(session, user_ids)

    checklist_done = sum(1 for c in checklist_rows if c.is_done)
    base = _list_item(
        task,
        names=names,
        statuses=statuses,
        now=now,
        checklist_total=len(checklist_rows),
        checklist_done=checklist_done,
    )
    checklist = []
    for c in checklist_rows:
        item = ChecklistItemOut.model_validate(c)
        item.done_by_name = names.get(c.done_by) if c.done_by else None
        checklist.append(item)
    attachments = []
    for a in attachment_rows:
        att = AttachmentOut.model_validate(a)
        att.uploaded_by_name = names.get(a.uploaded_by)
        attachments.append(att)
    hidden_ids = await hidden_ids_for(session, ctx)
    activity = []
    for a in activity_rows:
        act = ActivityOut.model_validate(a)
        act.actor_name = names.get(a.actor_id)
        if act.field == "project_id":
            # Do not reveal a hidden project through the change history.
            if act.from_value in hidden_ids:
                act.from_value = None
            if act.to_value in hidden_ids:
                act.to_value = None
        activity.append(act)

    return TaskDetailOut(
        **base.model_dump(),
        checklist=checklist,
        attachments=attachments,
        activity=activity,
        reminders=[ReminderOut.model_validate(r) for r in reminder_rows],
    )
