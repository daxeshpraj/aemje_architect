"""attendancepolicy.allow_self_approval

Revision ID: e5f0c3d4a2b1
Revises: d4e9b2c3a1f0
Create Date: 2026-12-10 12:10:00.000000

- attendancepolicy.allow_self_approval BOOLEAN NOT NULL DEFAULT false
  When false (default), a user cannot approve/deny their own leave, WFH,
  or checkout request. When true, admins may self-approve; decided_by ==
  requester is shown as "Self-approved" in lists/reports.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "e5f0c3d4a2b1"
down_revision: Union[str, Sequence[str], None] = "d4e9b2c3a1f0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "attendancepolicy",
        sa.Column(
            "allow_self_approval",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )


def downgrade() -> None:
    op.drop_column("attendancepolicy", "allow_self_approval")
