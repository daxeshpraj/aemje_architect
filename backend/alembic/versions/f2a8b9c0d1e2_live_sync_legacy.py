"""live_sync_legacy — add projectscope.amount_mode for live DB sync.

Matches server.py ProjectScope.amount_mode and lifespan ALTER:
  ALTER TABLE projectscope ADD COLUMN IF NOT EXISTS amount_mode VARCHAR DEFAULT 'text'

Revision ID: f2a8b9c0d1e2
Revises: e1f6a7b8c9d0
Create Date: 2026-04-11
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "f2a8b9c0d1e2"
down_revision: Union[str, None] = "e1f6a7b8c9d0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        sa.text(
            "ALTER TABLE projectscope "
            "ADD COLUMN IF NOT EXISTS amount_mode VARCHAR DEFAULT 'text'"
        )
    )


def downgrade() -> None:
    # No-op: amount_mode may already have existed on live DBs via lifespan ALTER
    # before this revision; dropping it would risk data loss.
    pass
