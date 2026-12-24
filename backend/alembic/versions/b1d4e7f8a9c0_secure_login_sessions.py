"""secure_login_sessions — usersession, loginlog, user.locked_until.

Server-side login sessions (JWT jti), login attempt audit, and username lockout.
Tables are Alembic-owned: keep them out of the lifespan create_all list.
IF NOT EXISTS covers a fresh install where create_all already built `user`
from the model (including locked_until).

Revision ID: b1d4e7f8a9c0
Revises: a9c1d2e3f4b5
Create Date: 2026-12-24
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op


revision: str = "b1d4e7f8a9c0"
down_revision: Union[str, None] = "a9c1d2e3f4b5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        'ALTER TABLE "user" ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP WITHOUT TIME ZONE'
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS usersession (
            id VARCHAR NOT NULL PRIMARY KEY,
            user_id VARCHAR NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
            created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL,
            last_seen_at TIMESTAMP WITHOUT TIME ZONE NOT NULL,
            expires_at TIMESTAMP WITHOUT TIME ZONE NOT NULL,
            revoked_at TIMESTAMP WITHOUT TIME ZONE,
            revoked_reason VARCHAR,
            ip VARCHAR,
            user_agent VARCHAR
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_usersession_user_id ON usersession (user_id)"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS loginlog (
            id VARCHAR NOT NULL PRIMARY KEY,
            username_tried VARCHAR NOT NULL,
            user_id VARCHAR REFERENCES "user"(id) ON DELETE SET NULL,
            success BOOLEAN NOT NULL,
            reason VARCHAR NOT NULL,
            ip VARCHAR,
            user_agent VARCHAR,
            created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL,
            CONSTRAINT ck_loginlog_reason CHECK (
                reason IN ('OK', 'BAD_PASSWORD', 'UNKNOWN_USER', 'LOCKED')
            )
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS ix_loginlog_username_created "
        "ON loginlog (username_tried, created_at)"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_loginlog_username_created")
    op.execute("DROP TABLE IF EXISTS loginlog")
    op.execute("DROP INDEX IF EXISTS ix_usersession_user_id")
    op.execute("DROP TABLE IF EXISTS usersession")
    op.execute('ALTER TABLE "user" DROP COLUMN IF EXISTS locked_until')
