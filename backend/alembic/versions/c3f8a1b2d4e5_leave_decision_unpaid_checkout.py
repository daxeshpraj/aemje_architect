"""leave decision_comment, balance unpaid, checkout_approval_status

Revision ID: c3f8a1b2d4e5
Revises: 466a891df9f9
Create Date: 2026-12-09 17:05:00.000000

- leaverequest.decision_comment (nullable text)
- wfhrequest.decision_comment (nullable text)
- leavebalance.unpaid (float, not null, default 0) — persisted excess / unpaid days
- attendanceday.checkout_approval_status (nullable attendancerequeststatus)
  for checkout approvals without a separate request table
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c3f8a1b2d4e5"
down_revision: Union[str, Sequence[str], None] = "466a891df9f9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# Reuse existing enum; create_type=False so we never emit CREATE TYPE.
attendancerequeststatus = postgresql.ENUM(
    "PENDING",
    "APPROVED",
    "DENIED",
    name="attendancerequeststatus",
    create_type=False,
)


def upgrade() -> None:
    op.add_column(
        "leaverequest",
        sa.Column("decision_comment", sa.Text(), nullable=True),
    )
    op.add_column(
        "wfhrequest",
        sa.Column("decision_comment", sa.Text(), nullable=True),
    )
    op.add_column(
        "leavebalance",
        sa.Column(
            "unpaid",
            sa.Float(),
            nullable=False,
            server_default="0",
        ),
    )
    op.add_column(
        "attendanceday",
        sa.Column(
            "checkout_approval_status",
            attendancerequeststatus,
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_column("attendanceday", "checkout_approval_status")
    op.drop_column("leavebalance", "unpaid")
    op.drop_column("wfhrequest", "decision_comment")
    op.drop_column("leaverequest", "decision_comment")
