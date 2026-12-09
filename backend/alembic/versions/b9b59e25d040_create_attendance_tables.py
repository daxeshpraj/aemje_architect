"""create_attendance_tables

Revision ID: b9b59e25d040
Revises: 7737018f014a
Create Date: 2026-12-09 15:30:00.000000

Hand-written. Creates attendance tables/enums/indexes/seeds only.
Does not alter or drop any pre-existing (non-attendance) tables.
"""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b9b59e25d040"
down_revision: Union[str, Sequence[str], None] = "7737018f014a"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

attendancedaystatus = postgresql.ENUM(
    "PRESENT",
    "ABSENT",
    "LEAVE",
    "WFH",
    "HOLIDAY",
    "WEEKLY_OFF",
    name="attendancedaystatus",
    create_type=False,
)
punctualitystatus = postgresql.ENUM(
    "ON_TIME",
    "UNDERTIME",
    "OVERTIME",
    name="punctualitystatus",
    create_type=False,
)
# Named attendancerequeststatus (not requeststatus) to avoid a generic clash.
attendancerequeststatus = postgresql.ENUM(
    "PENDING",
    "APPROVED",
    "DENIED",
    name="attendancerequeststatus",
    create_type=False,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def upgrade() -> None:
    bind = op.get_bind()
    attendancedaystatus.create(bind, checkfirst=True)
    punctualitystatus.create(bind, checkfirst=True)
    attendancerequeststatus.create(bind, checkfirst=True)

    op.create_table(
        "officelocation",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("address", sa.String(), nullable=True),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_officelocation_name", "officelocation", ["name"])

    op.create_table(
        "holiday",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("is_optional", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("date", name="uq_holiday_date"),
    )
    op.create_index("ix_holiday_date", "holiday", ["date"])

    op.create_table(
        "attendancepolicy",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("geofence_m", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("require_selfie", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("approve_visits", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "checkout_approval",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
        sa.Column("working_days", sa.JSON(), nullable=False),
        sa.Column("std_hours", sa.Float(), nullable=False, server_default="8"),
        sa.Column("grace_min", sa.Integer(), nullable=False, server_default="30"),
        sa.Column("annual_leave_quota", sa.Integer(), nullable=False, server_default="24"),
        sa.Column("leave_credit", sa.String(), nullable=False, server_default="YEARLY"),
        sa.Column("optional_holidays", sa.Integer(), nullable=False, server_default="10"),
        sa.Column("auto_leave", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("direct_wfh", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )

    op.create_table(
        "leavetype",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("is_paid", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "counts_against_quota",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("true"),
        ),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("name", name="uq_leavetype_name"),
    )
    op.create_index("ix_leavetype_name", "leavetype", ["name"])

    op.create_table(
        "attendanceday",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("staff_id", sa.String(), sa.ForeignKey("staff.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("status", attendancedaystatus, nullable=False),
        sa.Column("punctuality", punctualitystatus, nullable=True),
        sa.Column("check_in_at", sa.DateTime(), nullable=True),
        sa.Column("check_out_at", sa.DateTime(), nullable=True),
        sa.Column("check_in_lat", sa.Float(), nullable=True),
        sa.Column("check_in_lng", sa.Float(), nullable=True),
        sa.Column("check_out_lat", sa.Float(), nullable=True),
        sa.Column("check_out_lng", sa.Float(), nullable=True),
        sa.Column("check_in_selfie", sa.String(), nullable=True),
        sa.Column("check_out_selfie", sa.String(), nullable=True),
        sa.Column("worked_hours", sa.Float(), nullable=True),
        sa.Column(
            "office_location_id",
            sa.String(),
            sa.ForeignKey("officelocation.id"),
            nullable=True,
        ),
        sa.Column("notes", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("staff_id", "date", name="uq_attendanceday_staff_date"),
    )
    op.create_index("ix_attendanceday_staff_id", "attendanceday", ["staff_id"])
    op.create_index("ix_attendanceday_date", "attendanceday", ["date"])

    op.create_table(
        "leaverequest",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("staff_id", sa.String(), sa.ForeignKey("staff.id"), nullable=False),
        sa.Column("leave_type_id", sa.String(), sa.ForeignKey("leavetype.id"), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("half_day", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("days", sa.Numeric(6, 2), nullable=True),
        sa.Column("reason", sa.String(), nullable=True),
        sa.Column("status", attendancerequeststatus, nullable=False),
        sa.Column("filed_by", sa.String(), nullable=True),
        sa.Column("decided_by", sa.String(), nullable=True),
        sa.Column("decided_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_leaverequest_staff_id", "leaverequest", ["staff_id"])
    op.create_index("ix_leaverequest_leave_type_id", "leaverequest", ["leave_type_id"])
    op.create_index("ix_leaverequest_status", "leaverequest", ["status"])

    op.create_table(
        "wfhrequest",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("staff_id", sa.String(), sa.ForeignKey("staff.id"), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("reason", sa.String(), nullable=True),
        sa.Column("status", attendancerequeststatus, nullable=False),
        sa.Column("filed_by", sa.String(), nullable=True),
        sa.Column("decided_by", sa.String(), nullable=True),
        sa.Column("decided_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("staff_id", "date", name="uq_wfhrequest_staff_date"),
    )
    op.create_index("ix_wfhrequest_staff_id", "wfhrequest", ["staff_id"])
    op.create_index("ix_wfhrequest_date", "wfhrequest", ["date"])
    op.create_index("ix_wfhrequest_status", "wfhrequest", ["status"])

    op.create_table(
        "leavebalance",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("staff_id", sa.String(), sa.ForeignKey("staff.id"), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("entitled", sa.Float(), nullable=False, server_default="0"),
        sa.Column("used", sa.Float(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("staff_id", "year", name="uq_leavebalance_staff_year"),
    )
    op.create_index("ix_leavebalance_staff_id", "leavebalance", ["staff_id"])
    op.create_index("ix_leavebalance_year", "leavebalance", ["year"])

    now = _utcnow()
    working_days = json.dumps(["MON", "TUE", "WED", "THU", "FRI", "SAT"])
    op.execute(
        sa.text(
            """
            INSERT INTO attendancepolicy (
                id, geofence_m, require_selfie, approve_visits, checkout_approval,
                working_days, std_hours, grace_min, annual_leave_quota, leave_credit,
                optional_holidays, auto_leave, direct_wfh, created_at, updated_at
            ) VALUES (
                :id, 100, true, true, false,
                CAST(:working_days AS json), 8, 30, 24, 'YEARLY',
                10, false, false, :now, :now
            )
            """
        ).bindparams(
            id=str(uuid.uuid4()),
            working_days=working_days,
            now=now,
        )
    )

    leave_types = [
        ("Casual", True, True),
        ("Sick", True, True),
        ("Other", True, True),
        ("Unpaid", False, False),
    ]
    for name, is_paid, counts in leave_types:
        op.execute(
            sa.text(
                """
                INSERT INTO leavetype (
                    id, name, is_paid, counts_against_quota, is_active, created_at, updated_at
                ) VALUES (
                    :id, :name, :is_paid, :counts, true, :now, :now
                )
                """
            ).bindparams(
                id=str(uuid.uuid4()),
                name=name,
                is_paid=is_paid,
                counts=counts,
                now=now,
            )
        )


def downgrade() -> None:
    op.drop_table("leavebalance")
    op.drop_table("wfhrequest")
    op.drop_table("leaverequest")
    op.drop_table("attendanceday")
    op.drop_table("leavetype")
    op.drop_table("attendancepolicy")
    op.drop_table("holiday")
    op.drop_table("officelocation")

    bind = op.get_bind()
    attendancerequeststatus.drop(bind, checkfirst=True)
    punctualitystatus.drop(bind, checkfirst=True)
    attendancedaystatus.drop(bind, checkfirst=True)
