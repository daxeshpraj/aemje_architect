"""add_officelocation_geofence_m

Revision ID: 466a891df9f9
Revises: b9b59e25d040
Create Date: 2026-12-09 15:58:00.000000

Adds nullable geofence_m to officelocation only. No other changes.
"""

from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "466a891df9f9"
down_revision: Union[str, Sequence[str], None] = "b9b59e25d040"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "officelocation",
        sa.Column("geofence_m", sa.Integer(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("officelocation", "geofence_m")
