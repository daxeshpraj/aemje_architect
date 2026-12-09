"""baseline_current_schema

Empty baseline: the live database already has the current schema.
On existing DBs run: alembic stamp head
Do not use this revision to create tables.

Revision ID: 4f6d36cd9650
Revises:
Create Date: 2026-12-09 12:40:29.259115

"""
from typing import Sequence, Union

from alembic import op  # noqa: F401
import sqlalchemy as sa  # noqa: F401
import sqlmodel  # noqa: F401


# revision identifiers, used by Alembic.
revision: str = "4f6d36cd9650"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """No-op: schema already matches production/local DB at Alembic introduction."""
    pass


def downgrade() -> None:
    """No-op baseline — nothing to drop."""
    pass
