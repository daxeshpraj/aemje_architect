"""add_cancelled_project_status

Revision ID: 24ed892ea3ad
Revises: 4f6d36cd9650
Create Date: 2026-12-09 12:51:00.000000

"""
from typing import Sequence, Union

from alembic import op


revision: str = "24ed892ea3ad"
down_revision: Union[str, Sequence[str], None] = "4f6d36cd9650"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ADD VALUE cannot run inside a transaction on some Postgres versions.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE projectstatus ADD VALUE IF NOT EXISTS 'CANCELLED'")


def downgrade() -> None:
    # Postgres cannot drop a value from an existing enum type.
    pass
