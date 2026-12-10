"""attendancepolicy.tracking_start_date

Revision ID: b8c3d4e5f6a7
Revises: a7b2c3d4e5f6
Create Date: 2026-12-10 22:25:00.000000

- attendancepolicy.tracking_start_date DATE NULL
  Days before this date are excluded from working / present / absent
  in attendance reports (and related live absent logic).
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "b8c3d4e5f6a7"
down_revision: Union[str, Sequence[str], None] = "a7b2c3d4e5f6"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "attendancepolicy",
        sa.Column("tracking_start_date", sa.Date(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("attendancepolicy", "tracking_start_date")
