"""Create notification table + scheduler lock for due/overdue jobs.

Revision ID: e1f6a7b8c9d0
Revises: d0e5f6a7b8c9
Create Date: 2026-04-11
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "e1f6a7b8c9d0"
down_revision: Union[str, None] = "d0e5f6a7b8c9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "notification",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(),
            sa.ForeignKey("user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("link_type", sa.String(), nullable=False),
        sa.Column("link_id", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("read_at", sa.DateTime(), nullable=True),
    )
    op.create_index(
        "ix_notification_user_read",
        "notification",
        ["user_id", "read_at"],
    )
    op.create_index("ix_notification_user_created", "notification", ["user_id", "created_at"])

    # One row per scheduled job; last_run_ymd (IST) prevents same-day duplicates.
    op.create_table(
        "notification_scheduler_lock",
        sa.Column("job_key", sa.String(), primary_key=True),
        sa.Column("last_run_ymd", sa.String(), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
    )
    op.execute(
        sa.text(
            """
            INSERT INTO notification_scheduler_lock (job_key, last_run_ymd, updated_at)
            VALUES
              ('tasks_due_today', NULL, NULL),
              ('tasks_overdue', NULL, NULL)
            ON CONFLICT DO NOTHING
            """
        )
    )


def downgrade() -> None:
    op.drop_table("notification_scheduler_lock")
    op.drop_index("ix_notification_user_created", table_name="notification")
    op.drop_index("ix_notification_user_read", table_name="notification")
    op.drop_table("notification")
