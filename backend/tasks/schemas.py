"""Tasks request/response schemas."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Any, List, Optional

from pydantic import BaseModel, BeforeValidator, Field

from tasks.models import (
    TaskActivityType,
    TaskAutomation,
    TaskPriority,
    TaskRecurrence,
    TaskReviewStatus,
)


def _parse_utc_naive(value: Any) -> Optional[datetime]:
    """Accept ISO datetimes with/without timezone; store as naive UTC.

    Strings like '...Z', '...+00:00', '...+05:30', or naive ISO are OK.
    Also tolerates accidental '...+00:00Z'. None stays None.
    """
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        # Strip a trailing Z/z (including after an offset).
        if raw.endswith(("Z", "z")):
            raw = raw[:-1]
        try:
            dt = datetime.fromisoformat(raw)
        except ValueError as exc:
            raise ValueError(f"Invalid datetime: {value!r}") from exc
    else:
        raise ValueError(f"Expected datetime or ISO string, got {type(value).__name__}")

    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


UtcNaiveDatetime = Annotated[
    datetime,
    BeforeValidator(_parse_utc_naive),
]
OptionalUtcNaiveDatetime = Annotated[
    Optional[datetime],
    BeforeValidator(_parse_utc_naive),
]


class TaskStatusOut(BaseModel):
    id: str
    name: str
    colour: str
    sort_order: int
    automation: TaskAutomation
    is_done: bool
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class TaskStatusCreate(BaseModel):
    name: str
    colour: str
    sort_order: int = 0
    automation: TaskAutomation = TaskAutomation.NONE
    is_done: bool = False


class TaskStatusUpdate(BaseModel):
    name: Optional[str] = None
    colour: Optional[str] = None
    sort_order: Optional[int] = None
    automation: Optional[TaskAutomation] = None
    is_done: Optional[bool] = None


class ChecklistTemplateOut(BaseModel):
    id: str
    name: str
    items: List[str]
    is_active: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class ChecklistTemplateCreate(BaseModel):
    name: str
    items: List[str] = Field(default_factory=list)
    is_active: bool = True


class ChecklistTemplateUpdate(BaseModel):
    name: Optional[str] = None
    items: Optional[List[str]] = None
    is_active: Optional[bool] = None


class ChecklistItemOut(BaseModel):
    id: str
    task_id: str
    text: str
    sort_order: int
    is_done: bool
    done_by: Optional[str] = None
    done_by_name: Optional[str] = None
    done_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class ChecklistItemCreate(BaseModel):
    text: str
    sort_order: Optional[int] = None


class ChecklistItemUpdate(BaseModel):
    text: Optional[str] = None
    sort_order: Optional[int] = None
    is_done: Optional[bool] = None


class ChecklistImportBody(BaseModel):
    template_id: str


class AttachmentOut(BaseModel):
    id: str
    task_id: str
    file_url: str
    file_name: str
    mime_type: Optional[str] = None
    size: Optional[int] = None
    uploaded_by: str
    uploaded_by_name: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class AttachmentCreate(BaseModel):
    file_url: str
    file_name: str
    mime_type: Optional[str] = None
    size: Optional[int] = None


class ActivityOut(BaseModel):
    id: str
    task_id: str
    actor_id: str
    actor_name: Optional[str] = None
    type: TaskActivityType
    field: Optional[str] = None
    from_value: Optional[str] = None
    to_value: Optional[str] = None
    comment_text: Optional[str] = None
    attachment_url: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class CommentCreate(BaseModel):
    text: str
    attachment_url: Optional[str] = None


class TaskCreate(BaseModel):
    title: str
    description: Optional[str] = None
    assignee_id: Optional[str] = None
    reviewer_id: Optional[str] = None
    status_id: Optional[str] = None
    priority: TaskPriority = TaskPriority.MEDIUM
    rank: int = Field(default=50, ge=1, le=99)
    due_at: OptionalUtcNaiveDatetime = None
    recurrence: TaskRecurrence = TaskRecurrence.NONE
    project_id: Optional[str] = None
    reminders: Optional[List[UtcNaiveDatetime]] = None


class TaskUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    assignee_id: Optional[str] = None
    reviewer_id: Optional[str] = None
    status_id: Optional[str] = None
    priority: Optional[TaskPriority] = None
    rank: Optional[int] = Field(default=None, ge=1, le=99)
    due_at: OptionalUtcNaiveDatetime = None
    recurrence: Optional[TaskRecurrence] = None
    project_id: Optional[str] = None
    review_status: Optional[TaskReviewStatus] = None
    reminders: Optional[List[UtcNaiveDatetime]] = None


class TaskListItemOut(BaseModel):
    id: str
    code: str
    title: str
    description: Optional[str] = None
    assignee_id: str
    assignee_name: Optional[str] = None
    reviewer_id: Optional[str] = None
    reviewer_name: Optional[str] = None
    created_by: str
    created_by_name: Optional[str] = None
    status_id: str
    status_name: Optional[str] = None
    status_colour: Optional[str] = None
    status_is_done: Optional[bool] = None
    priority: TaskPriority
    rank: int
    due_at: Optional[datetime] = None
    recurrence: TaskRecurrence
    parent_recurring_id: Optional[str] = None
    project_id: Optional[str] = None
    review_status: TaskReviewStatus
    completed_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    overdue: bool = False
    # Always present on list/detail (computed; not ORM columns).
    checklist_total: int = Field(default=0)
    checklist_done: int = Field(default=0)

    model_config = {"from_attributes": True}


class ReminderOut(BaseModel):
    id: str
    remind_at: datetime
    sent_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class TaskDetailOut(TaskListItemOut):
    checklist: List[ChecklistItemOut] = Field(default_factory=list)
    attachments: List[AttachmentOut] = Field(default_factory=list)
    activity: List[ActivityOut] = Field(default_factory=list)
    reminders: List[ReminderOut] = Field(default_factory=list)


class TaskPersonOut(BaseModel):
    id: str
    name: str
    linked_staff_id: Optional[str] = None


class TaskProjectOut(BaseModel):
    id: str
    name: str


class TaskListOut(BaseModel):
    items: List[TaskListItemOut]
    total: int
    page: int
    page_size: int


class SendForReviewOut(BaseModel):
    id: str
    review_status: TaskReviewStatus


class ReviewBody(BaseModel):
    decision: str  # APPROVE | RETURN
    comment: Optional[str] = None


class AssigneeSummaryOut(BaseModel):
    assignee_id: str
    assignee_name: Optional[str] = None
    total: int
    overdue: int
    done: int
    pending: int


class TaskSummaryOut(BaseModel):
    total: int
    pending: int
    overdue: int
    completed: int
    by_assignee: List[AssigneeSummaryOut] = Field(default_factory=list)
