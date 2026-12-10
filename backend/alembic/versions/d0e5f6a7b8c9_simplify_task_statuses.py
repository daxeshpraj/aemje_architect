"""Simplify task statuses for plain-language UI.

- Rename Created → \"To do\", In-Progress → \"Doing\"
- Move any tasks in Review → Doing, then delete Review status
- Done stays Done

Revision ID: d0e5f6a7b8c9
Revises: c9d4e5f6a7b8
Create Date: 2026-04-11
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "d0e5f6a7b8c9"
down_revision: Union[str, None] = "c9d4e5f6a7b8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()

    # Rename display names (automation / is_done unchanged).
    conn.execute(
        sa.text("UPDATE taskstatus SET name = 'To do', updated_at = NOW() WHERE name = 'Created'")
    )
    conn.execute(
        sa.text(
            "UPDATE taskstatus SET name = 'Doing', updated_at = NOW() WHERE name = 'In-Progress'"
        )
    )

    doing_id = conn.execute(
        sa.text("SELECT id FROM taskstatus WHERE name = 'Doing' LIMIT 1")
    ).scalar()
    review_id = conn.execute(
        sa.text("SELECT id FROM taskstatus WHERE name = 'Review' LIMIT 1")
    ).scalar()

    if review_id and doing_id:
        conn.execute(
            sa.text(
                """
                UPDATE task
                SET status_id = :doing_id, updated_at = NOW()
                WHERE status_id = :review_id
                """
            ),
            {"doing_id": doing_id, "review_id": review_id},
        )
        # Activity rows may reference status ids as string values; leave history as-is.
        conn.execute(
            sa.text("DELETE FROM taskstatus WHERE id = :review_id"),
            {"review_id": review_id},
        )
    elif review_id and not doing_id:
        # Fallback: rename Review → Doing if In-Progress was missing.
        conn.execute(
            sa.text(
                """
                UPDATE taskstatus
                SET name = 'Doing', colour = '#3b82f6', sort_order = 2,
                    automation = CAST('NONE' AS taskautomation),
                    is_done = false, updated_at = NOW()
                WHERE id = :review_id
                """
            ),
            {"review_id": review_id},
        )

    # Keep Done sort_order after Doing.
    conn.execute(
        sa.text(
            """
            UPDATE taskstatus SET sort_order = 1, updated_at = NOW() WHERE name = 'To do'
            """
        )
    )
    conn.execute(
        sa.text(
            """
            UPDATE taskstatus SET sort_order = 2, updated_at = NOW() WHERE name = 'Doing'
            """
        )
    )
    conn.execute(
        sa.text(
            """
            UPDATE taskstatus SET sort_order = 3, updated_at = NOW() WHERE name = 'Done'
            """
        )
    )


def downgrade() -> None:
    import uuid
    from datetime import datetime, timezone

    conn = op.get_bind()
    now = datetime.now(timezone.utc).replace(tzinfo=None)

    conn.execute(
        sa.text("UPDATE taskstatus SET name = 'Created', updated_at = NOW() WHERE name = 'To do'")
    )
    conn.execute(
        sa.text(
            "UPDATE taskstatus SET name = 'In-Progress', updated_at = NOW() WHERE name = 'Doing'"
        )
    )

    review = conn.execute(
        sa.text("SELECT id FROM taskstatus WHERE name = 'Review' LIMIT 1")
    ).scalar()
    if not review:
        conn.execute(
            sa.text(
                """
                INSERT INTO taskstatus (
                    id, name, colour, sort_order, automation, is_done, created_at, updated_at
                ) VALUES (
                    :id, 'Review', '#f59e0b', 3,
                    CAST('NONE' AS taskautomation),
                    false, :now, :now
                )
                """
            ),
            {"id": str(uuid.uuid4()), "now": now},
        )

    conn.execute(
        sa.text("UPDATE taskstatus SET sort_order = 1 WHERE name = 'Created'")
    )
    conn.execute(
        sa.text("UPDATE taskstatus SET sort_order = 2 WHERE name = 'In-Progress'")
    )
    conn.execute(
        sa.text("UPDATE taskstatus SET sort_order = 3 WHERE name = 'Review'")
    )
    conn.execute(
        sa.text("UPDATE taskstatus SET sort_order = 4 WHERE name = 'Done'")
    )
