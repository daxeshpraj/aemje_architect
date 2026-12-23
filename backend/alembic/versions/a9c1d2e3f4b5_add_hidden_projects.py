"""add_hidden_projects — project.is_hidden + projecthidelog.

Adds the owner-controlled "hidden project" flag and its audit log.
Statements use IF NOT EXISTS because the legacy lifespan create_all builds a
brand-new `project` table from the model (with these columns already present)
on a fresh install. `projecthidelog` is owned by Alembic only.

Revision ID: a9c1d2e3f4b5
Revises: f2a8b9c0d1e2
Create Date: 2026-12-23
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op


revision: str = "a9c1d2e3f4b5"
down_revision: Union[str, None] = "f2a8b9c0d1e2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE project "
        "ADD COLUMN IF NOT EXISTS is_hidden BOOLEAN NOT NULL DEFAULT false"
    )
    op.execute(
        "ALTER TABLE project "
        "ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMP WITHOUT TIME ZONE"
    )
    op.execute("ALTER TABLE project ADD COLUMN IF NOT EXISTS hidden_by VARCHAR")
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_project_is_hidden ON project (is_hidden)"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS projecthidelog (
            id VARCHAR NOT NULL PRIMARY KEY,
            project_id VARCHAR NOT NULL REFERENCES project (id),
            action VARCHAR NOT NULL,
            user_id VARCHAR NOT NULL,
            created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL,
            CONSTRAINT ck_projecthidelog_action CHECK (action IN ('HIDE', 'UNHIDE'))
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_projecthidelog_project_id "
        "ON projecthidelog (project_id)"
    )


def downgrade() -> None:
    # Destroys the hide audit log and every hidden flag: all projects become
    # visible again.
    op.execute("DROP TABLE IF EXISTS projecthidelog")
    op.execute("DROP INDEX IF EXISTS ix_project_is_hidden")
    op.execute("ALTER TABLE project DROP COLUMN IF EXISTS hidden_by")
    op.execute("ALTER TABLE project DROP COLUMN IF EXISTS hidden_at")
    op.execute("ALTER TABLE project DROP COLUMN IF EXISTS is_hidden")
