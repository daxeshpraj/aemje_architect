"""create_task_tables

Revision ID: c9d4e5f6a7b8
Revises: b8c3d4e5f6a7
Create Date: 2026-12-10 22:50:00.000000

Hand-written. Creates task feature tables/enums/sequence/indexes/seed statuses.
Does not alter or drop legacy tables (projecttask, executiontemplatetask, etc.).
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c9d4e5f6a7b8"
down_revision: Union[str, Sequence[str], None] = "b8c3d4e5f6a7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

taskautomation = postgresql.ENUM(
    "CREATION",
    "COMPLETION",
    "NONE",
    name="taskautomation",
    create_type=False,
)
taskpriority = postgresql.ENUM(
    "LOW",
    "MEDIUM",
    "HIGH",
    "CRITICAL",
    name="taskpriority",
    create_type=False,
)
taskrecurrence = postgresql.ENUM(
    "NONE",
    "DAILY",
    "WEEKLY",
    "MONTHLY",
    name="taskrecurrence",
    create_type=False,
)
taskreviewstatus = postgresql.ENUM(
    "NONE",
    "SENT",
    "APPROVED",
    "RETURNED",
    name="taskreviewstatus",
    create_type=False,
)
taskactivitytype = postgresql.ENUM(
    "CREATED",
    "ASSIGNED",
    "STATUS_CHANGED",
    "FIELD_CHANGED",
    "COMMENT",
    "REVIEW_SENT",
    "REVIEW_DECIDED",
    "CHECKLIST",
    "ATTACHMENT",
    name="taskactivitytype",
    create_type=False,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def upgrade() -> None:
    bind = op.get_bind()
    taskautomation.create(bind, checkfirst=True)
    taskpriority.create(bind, checkfirst=True)
    taskrecurrence.create(bind, checkfirst=True)
    taskreviewstatus.create(bind, checkfirst=True)
    taskactivitytype.create(bind, checkfirst=True)

    op.execute(sa.text("CREATE SEQUENCE task_code_seq START WITH 1 INCREMENT BY 1"))

    op.create_table(
        "taskstatus",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("colour", sa.String(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("automation", taskautomation, nullable=False),
        sa.Column("is_done", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )

    op.create_table(
        "task",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column(
            "code",
            sa.String(),
            nullable=False,
            unique=True,
            server_default=sa.text("('AEM-' || nextval('task_code_seq')::text)"),
        ),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("assignee_id", sa.String(), nullable=False),
        sa.Column("reviewer_id", sa.String(), nullable=True),
        sa.Column("created_by", sa.String(), nullable=False),
        sa.Column("status_id", sa.String(), nullable=False),
        sa.Column("priority", taskpriority, nullable=False),
        sa.Column("rank", sa.Integer(), nullable=False, server_default="50"),
        sa.Column("due_at", sa.DateTime(), nullable=True),
        sa.Column("recurrence", taskrecurrence, nullable=False),
        sa.Column("parent_recurring_id", sa.String(), nullable=True),
        sa.Column("project_id", sa.String(), nullable=True),
        sa.Column("review_status", taskreviewstatus, nullable=False),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["assignee_id"], ["user.id"], name="fk_task_assignee_id"
        ),
        sa.ForeignKeyConstraint(
            ["reviewer_id"], ["user.id"], name="fk_task_reviewer_id"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["user.id"], name="fk_task_created_by"
        ),
        sa.ForeignKeyConstraint(
            ["status_id"], ["taskstatus.id"], name="fk_task_status_id"
        ),
        sa.ForeignKeyConstraint(
            ["parent_recurring_id"],
            ["task.id"],
            name="fk_task_parent_recurring_id",
        ),
        sa.ForeignKeyConstraint(
            ["project_id"], ["project.id"], name="fk_task_project_id"
        ),
        sa.CheckConstraint("rank >= 1 AND rank <= 99", name="ck_task_rank_range"),
    )
    op.create_index("ix_task_assignee_id", "task", ["assignee_id"])
    op.create_index("ix_task_reviewer_id", "task", ["reviewer_id"])
    op.create_index("ix_task_status_id", "task", ["status_id"])
    op.create_index("ix_task_project_id", "task", ["project_id"])
    op.create_index("ix_task_due_at", "task", ["due_at"])

    op.create_table(
        "taskreminder",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("task_id", sa.String(), nullable=False),
        sa.Column("remind_at", sa.DateTime(), nullable=False),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["task.id"],
            name="fk_taskreminder_task_id",
            ondelete="CASCADE",
        ),
    )
    op.create_index("ix_taskreminder_task_id", "taskreminder", ["task_id"])

    op.create_table(
        "taskchecklistitem",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("task_id", sa.String(), nullable=False),
        sa.Column("text", sa.String(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_done", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("done_by", sa.String(), nullable=True),
        sa.Column("done_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["task.id"],
            name="fk_taskchecklistitem_task_id",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["done_by"], ["user.id"], name="fk_taskchecklistitem_done_by"
        ),
    )
    op.create_index("ix_taskchecklistitem_task_id", "taskchecklistitem", ["task_id"])

    op.create_table(
        "taskattachment",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("task_id", sa.String(), nullable=False),
        sa.Column("file_url", sa.String(), nullable=False),
        sa.Column("file_name", sa.String(), nullable=False),
        sa.Column("mime_type", sa.String(), nullable=True),
        sa.Column("size", sa.Integer(), nullable=True),
        sa.Column("uploaded_by", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["task.id"],
            name="fk_taskattachment_task_id",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["uploaded_by"], ["user.id"], name="fk_taskattachment_uploaded_by"
        ),
    )
    op.create_index("ix_taskattachment_task_id", "taskattachment", ["task_id"])

    op.create_table(
        "taskactivity",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("task_id", sa.String(), nullable=False),
        sa.Column("actor_id", sa.String(), nullable=False),
        sa.Column("type", taskactivitytype, nullable=False),
        sa.Column("field", sa.String(), nullable=True),
        sa.Column("from_value", sa.Text(), nullable=True),
        sa.Column("to_value", sa.Text(), nullable=True),
        sa.Column("comment_text", sa.Text(), nullable=True),
        sa.Column("attachment_url", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["task.id"],
            name="fk_taskactivity_task_id",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["actor_id"], ["user.id"], name="fk_taskactivity_actor_id"
        ),
    )
    op.create_index("ix_taskactivity_task_id", "taskactivity", ["task_id"])

    op.create_table(
        "checklisttemplate",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )

    now = _utcnow()
    seeds = [
        ("Created", "#94a3b8", 1, "CREATION", False),
        ("In-Progress", "#3b82f6", 2, "NONE", False),
        ("Review", "#f59e0b", 3, "NONE", False),
        ("Done", "#22c55e", 4, "COMPLETION", True),
    ]
    for name, colour, sort_order, automation, is_done in seeds:
        op.execute(
            sa.text(
                """
                INSERT INTO taskstatus (
                    id, name, colour, sort_order, automation, is_done, created_at, updated_at
                ) VALUES (
                    :id, :name, :colour, :sort_order,
                    CAST(:automation AS taskautomation),
                    :is_done, :now, :now
                )
                """
            ).bindparams(
                id=str(uuid.uuid4()),
                name=name,
                colour=colour,
                sort_order=sort_order,
                automation=automation,
                is_done=is_done,
                now=now,
            )
        )


def downgrade() -> None:
    op.drop_table("checklisttemplate")
    op.drop_table("taskactivity")
    op.drop_table("taskattachment")
    op.drop_table("taskchecklistitem")
    op.drop_table("taskreminder")
    op.drop_table("task")
    op.drop_table("taskstatus")

    op.execute(sa.text("DROP SEQUENCE IF EXISTS task_code_seq"))

    bind = op.get_bind()
    taskactivitytype.drop(bind, checkfirst=True)
    taskreviewstatus.drop(bind, checkfirst=True)
    taskrecurrence.drop(bind, checkfirst=True)
    taskpriority.drop(bind, checkfirst=True)
    taskautomation.drop(bind, checkfirst=True)
