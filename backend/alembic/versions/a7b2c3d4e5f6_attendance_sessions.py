"""attendancesession + attendanceday daily summary fields

Revision ID: a7b2c3d4e5f6
Revises: f6a1d2e3b4c5
Create Date: 2026-12-10 17:10:00.000000

- Create attendancesession (per punch pair under a day)
- Add attendanceday.first_check_in_at, last_check_out_at,
  worked_minutes, away_minutes
- Backfill one session per existing day with check_in_at
- Legacy punch columns on attendanceday are KEPT (unused by app code);
  drop them in a later revision after verification.
"""

from __future__ import annotations

import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a7b2c3d4e5f6"
down_revision: Union[str, Sequence[str], None] = "f6a1d2e3b4c5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "attendancesession",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("attendance_day_id", sa.String(), nullable=False),
        sa.Column("check_in_at", sa.DateTime(), nullable=False),
        sa.Column("check_out_at", sa.DateTime(), nullable=True),
        sa.Column("check_in_lat", sa.Float(), nullable=True),
        sa.Column("check_in_lng", sa.Float(), nullable=True),
        sa.Column("office_location_id", sa.String(), nullable=True),
        sa.Column("check_in_selfie", sa.String(), nullable=True),
        sa.Column("check_out_lat", sa.Float(), nullable=True),
        sa.Column("check_out_lng", sa.Float(), nullable=True),
        sa.Column("check_out_selfie", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["attendance_day_id"],
            ["attendanceday.id"],
            name="fk_attendancesession_attendance_day_id",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["office_location_id"],
            ["officelocation.id"],
            name="fk_attendancesession_office_location_id",
        ),
    )
    op.create_index(
        "ix_attendancesession_attendance_day_id",
        "attendancesession",
        ["attendance_day_id"],
    )

    op.add_column(
        "attendanceday",
        sa.Column("first_check_in_at", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "attendanceday",
        sa.Column("last_check_out_at", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "attendanceday",
        sa.Column("worked_minutes", sa.Float(), nullable=True),
    )
    op.add_column(
        "attendanceday",
        sa.Column("away_minutes", sa.Float(), nullable=True),
    )

    conn = op.get_bind()
    rows = conn.execute(
        sa.text(
            """
            SELECT id, check_in_at, check_out_at, check_in_lat, check_in_lng,
                   check_out_lat, check_out_lng, check_in_selfie, check_out_selfie,
                   office_location_id, worked_hours, created_at
            FROM attendanceday
            WHERE check_in_at IS NOT NULL
            """
        )
    ).mappings().all()

    for row in rows:
        day_id = row["id"]
        check_in_at = row["check_in_at"]
        check_out_at = row["check_out_at"]
        worked_hours = row["worked_hours"]
        # Summary: first_in = legacy in; last_out = legacy out;
        # worked_minutes from worked_hours*60 or timestamps; away_minutes = 0.
        if worked_hours is not None:
            worked_minutes = round(float(worked_hours) * 60.0, 2)
        elif check_in_at is not None and check_out_at is not None:
            worked_minutes = round(
                (check_out_at - check_in_at).total_seconds() / 60.0, 2
            )
        else:
            worked_minutes = None

        sess_id = str(uuid.uuid4())
        conn.execute(
            sa.text(
                """
                INSERT INTO attendancesession (
                    id, attendance_day_id, check_in_at, check_out_at,
                    check_in_lat, check_in_lng, office_location_id, check_in_selfie,
                    check_out_lat, check_out_lng, check_out_selfie, created_at
                ) VALUES (
                    :id, :day_id, :check_in_at, :check_out_at,
                    :check_in_lat, :check_in_lng, :office_location_id, :check_in_selfie,
                    :check_out_lat, :check_out_lng, :check_out_selfie, :created_at
                )
                """
            ),
            {
                "id": sess_id,
                "day_id": day_id,
                "check_in_at": check_in_at,
                "check_out_at": check_out_at,
                "check_in_lat": row["check_in_lat"],
                "check_in_lng": row["check_in_lng"],
                "office_location_id": row["office_location_id"],
                "check_in_selfie": row["check_in_selfie"],
                "check_out_lat": row["check_out_lat"],
                "check_out_lng": row["check_out_lng"],
                "check_out_selfie": row["check_out_selfie"],
                "created_at": row["created_at"] or check_in_at,
            },
        )
        conn.execute(
            sa.text(
                """
                UPDATE attendanceday
                SET first_check_in_at = :first_in,
                    last_check_out_at = :last_out,
                    worked_minutes = :worked,
                    away_minutes = 0
                WHERE id = :id
                """
            ),
            {
                "id": day_id,
                "first_in": check_in_at,
                "last_out": check_out_at,
                "worked": worked_minutes,
            },
        )

    # Legacy columns intentionally retained:
    # check_in_at, check_out_at, check_in_lat/lng, check_out_lat/lng,
    # check_in_selfie, check_out_selfie, worked_hours


def downgrade() -> None:
    """Drop only new table/columns. Legacy punch columns are untouched."""
    op.drop_column("attendanceday", "away_minutes")
    op.drop_column("attendanceday", "worked_minutes")
    op.drop_column("attendanceday", "last_check_out_at")
    op.drop_column("attendanceday", "first_check_in_at")

    op.drop_index(
        "ix_attendancesession_attendance_day_id", table_name="attendancesession"
    )
    op.drop_table("attendancesession")
