"""Tasks SQLModel tables.

Datetimes are stored as naive UTC (same convention as server.py / attendance).

Postgres ENUM types for this package are Alembic-only. Column definitions use
sqlalchemy.dialects.postgresql.ENUM(..., create_type=False) so SQLModel/create_all
never emits CREATE TYPE for them. Create those types only in Alembic revisions
(enum.create(bind, checkfirst=True)).

Task / related tables are created ONLY by Alembic — not by lifespan create_all.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import List, Optional

from sqlalchemy import Column, DateTime, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.dialects.postgresql import ENUM as PG_ENUM
from sqlmodel import Field, SQLModel


def _utcnow_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def naive_dt(**kwargs):
    """Match server.py: DB columns are timezone-naive UTC."""
    return Field(sa_type=DateTime(timezone=False), **kwargs)


class TaskAutomation(str, Enum):
    CREATION = "CREATION"
    COMPLETION = "COMPLETION"
    NONE = "NONE"


class TaskPriority(str, Enum):
    LOW = "LOW"
    MEDIUM = "MEDIUM"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class TaskRecurrence(str, Enum):
    NONE = "NONE"
    DAILY = "DAILY"
    WEEKLY = "WEEKLY"
    MONTHLY = "MONTHLY"


class TaskReviewStatus(str, Enum):
    NONE = "NONE"
    SENT = "SENT"
    APPROVED = "APPROVED"
    RETURNED = "RETURNED"


class TaskActivityType(str, Enum):
    CREATED = "CREATED"
    ASSIGNED = "ASSIGNED"
    STATUS_CHANGED = "STATUS_CHANGED"
    FIELD_CHANGED = "FIELD_CHANGED"
    COMMENT = "COMMENT"
    REVIEW_SENT = "REVIEW_SENT"
    REVIEW_DECIDED = "REVIEW_DECIDED"
    CHECKLIST = "CHECKLIST"
    ATTACHMENT = "ATTACHMENT"


def _pg_enum(enum_cls: type[Enum], name: str) -> PG_ENUM:
    return PG_ENUM(
        enum_cls,
        name=name,
        values_callable=lambda obj: [e.value for e in obj],
        create_type=False,
    )


taskautomation_enum = _pg_enum(TaskAutomation, "taskautomation")
taskpriority_enum = _pg_enum(TaskPriority, "taskpriority")
taskrecurrence_enum = _pg_enum(TaskRecurrence, "taskrecurrence")
taskreviewstatus_enum = _pg_enum(TaskReviewStatus, "taskreviewstatus")
taskactivitytype_enum = _pg_enum(TaskActivityType, "taskactivitytype")


class TaskStatus(SQLModel, table=True):
    __tablename__ = "taskstatus"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str
    colour: str
    sort_order: int = Field(default=0)
    automation: TaskAutomation = Field(
        default=TaskAutomation.NONE,
        sa_column=Column(taskautomation_enum, nullable=False),
    )
    is_done: bool = Field(default=False)
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class Task(SQLModel, table=True):
    __tablename__ = "task"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    # Populated from Postgres sequence task_code_seq as "AEM-<n>" (server default).
    code: str = Field(unique=True, index=True)
    title: str
    description: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    assignee_id: str = Field(foreign_key="user.id", index=True)
    reviewer_id: Optional[str] = Field(default=None, foreign_key="user.id", index=True)
    created_by: str = Field(foreign_key="user.id")
    status_id: str = Field(foreign_key="taskstatus.id", index=True)
    priority: TaskPriority = Field(
        default=TaskPriority.MEDIUM,
        sa_column=Column(taskpriority_enum, nullable=False),
    )
    rank: int = Field(default=50)  # 1–99
    due_at: Optional[datetime] = naive_dt(default=None, index=True)
    recurrence: TaskRecurrence = Field(
        default=TaskRecurrence.NONE,
        sa_column=Column(taskrecurrence_enum, nullable=False),
    )
    parent_recurring_id: Optional[str] = Field(default=None, foreign_key="task.id")
    project_id: Optional[str] = Field(default=None, foreign_key="project.id", index=True)
    review_status: TaskReviewStatus = Field(
        default=TaskReviewStatus.NONE,
        sa_column=Column(taskreviewstatus_enum, nullable=False),
    )
    completed_at: Optional[datetime] = naive_dt(default=None)
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class TaskReminder(SQLModel, table=True):
    __tablename__ = "taskreminder"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    task_id: str = Field(
        sa_column=Column(
            String,
            ForeignKey("task.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    remind_at: datetime = naive_dt()
    sent_at: Optional[datetime] = naive_dt(default=None)


class TaskChecklistItem(SQLModel, table=True):
    __tablename__ = "taskchecklistitem"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    task_id: str = Field(
        sa_column=Column(
            String,
            ForeignKey("task.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    text: str
    sort_order: int = Field(default=0)
    is_done: bool = Field(default=False)
    done_by: Optional[str] = Field(default=None, foreign_key="user.id")
    done_at: Optional[datetime] = naive_dt(default=None)


class TaskAttachment(SQLModel, table=True):
    __tablename__ = "taskattachment"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    task_id: str = Field(
        sa_column=Column(
            String,
            ForeignKey("task.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    file_url: str
    file_name: str
    mime_type: Optional[str] = None
    size: Optional[int] = Field(default=None, sa_column=Column(Integer, nullable=True))
    uploaded_by: str = Field(foreign_key="user.id")
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)


class TaskActivity(SQLModel, table=True):
    __tablename__ = "taskactivity"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    task_id: str = Field(
        sa_column=Column(
            String,
            ForeignKey("task.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        )
    )
    actor_id: str = Field(foreign_key="user.id")
    type: TaskActivityType = Field(
        sa_column=Column(taskactivitytype_enum, nullable=False),
    )
    field: Optional[str] = None
    from_value: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    to_value: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    comment_text: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    attachment_url: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)


class ChecklistTemplate(SQLModel, table=True):
    __tablename__ = "checklisttemplate"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str
    items: List[str] = Field(default_factory=list, sa_column=Column(JSON, nullable=False))
    is_active: bool = Field(default=True)
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
