"""staff.reports_to + attendanceday checkout decision fields

Revision ID: f6a1d2e3b4c5
Revises: e5f0c3d4a2b1
Create Date: 2026-12-10 13:40:00.000000

- staff.reports_to_staff_id VARCHAR NULL
    FK → staff.id (reporting manager). Self-ref / cycles enforced in API.
- attendanceday.checkout_decided_by VARCHAR NULL FK → user.id
- attendanceday.checkout_decided_at TIMESTAMP NULL
- attendanceday.checkout_decision_comment TEXT NULL
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "f6a1d2e3b4c5"
down_revision: Union[str, Sequence[str], None] = "e5f0c3d4a2b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "staff",
        sa.Column("reports_to_staff_id", sa.String(), nullable=True),
    )
    op.create_foreign_key(
        "fk_staff_reports_to_staff_id",
        "staff",
        "staff",
        ["reports_to_staff_id"],
        ["id"],
    )
    op.create_index(
        "ix_staff_reports_to_staff_id",
        "staff",
        ["reports_to_staff_id"],
    )

    op.add_column(
        "attendanceday",
        sa.Column("checkout_decided_by", sa.String(), nullable=True),
    )
    op.add_column(
        "attendanceday",
        sa.Column("checkout_decided_at", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "attendanceday",
        sa.Column("checkout_decision_comment", sa.Text(), nullable=True),
    )
    op.create_foreign_key(
        "fk_attendanceday_checkout_decided_by",
        "attendanceday",
        "user",
        ["checkout_decided_by"],
        ["id"],
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_attendanceday_checkout_decided_by",
        "attendanceday",
        type_="foreignkey",
    )
    op.drop_column("attendanceday", "checkout_decision_comment")
    op.drop_column("attendanceday", "checkout_decided_at")
    op.drop_column("attendanceday", "checkout_decided_by")

    op.drop_index("ix_staff_reports_to_staff_id", table_name="staff")
    op.drop_constraint("fk_staff_reports_to_staff_id", "staff", type_="foreignkey")
    op.drop_column("staff", "reports_to_staff_id")
