"""In-app notifications — Alembic-owned table."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Column, DateTime, ForeignKey, String, Text
from sqlmodel import Field, SQLModel


def _utcnow_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Notification(SQLModel, table=True):
    __tablename__ = "notification"

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    user_id: str = Field(
        sa_column=Column(String, ForeignKey("user.id", ondelete="CASCADE"), nullable=False)
    )
    title: str = Field(sa_column=Column(String, nullable=False))
    body: str = Field(sa_column=Column(Text, nullable=False))
    link_type: str = Field(sa_column=Column(String, nullable=False))  # task|leave|wfh|checkout
    link_id: str = Field(sa_column=Column(String, nullable=False))
    created_at: datetime = Field(
        default_factory=_utcnow_naive,
        sa_column=Column(DateTime(timezone=False), nullable=False),
    )
    read_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime(timezone=False), nullable=True),
    )


class NotificationSchedulerLock(SQLModel, table=True):
    __tablename__ = "notification_scheduler_lock"

    job_key: str = Field(sa_column=Column(String, primary_key=True))
    last_run_ymd: Optional[str] = Field(default=None, sa_column=Column(String, nullable=True))
    updated_at: Optional[datetime] = Field(
        default=None,
        sa_column=Column(DateTime(timezone=False), nullable=True),
    )
