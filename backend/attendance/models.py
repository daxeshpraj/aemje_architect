"""Attendance SQLModel tables.

Datetimes are stored as naive UTC (same convention as server.py).
Attendance calendar days are interpreted in Asia/Kolkata via core.timeutil.

Postgres ENUM types for this package are Alembic-only. Column definitions use
sqlalchemy.dialects.postgresql.ENUM(..., create_type=False) so SQLModel/create_all
never emits CREATE TYPE for them.
"""

from __future__ import annotations

import uuid
from datetime import date as DateOnly
from datetime import datetime, timezone
from decimal import Decimal
from enum import Enum
from typing import List, Optional

from sqlalchemy import Column, Date, DateTime, JSON, Numeric, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import ENUM as PG_ENUM
from sqlmodel import Field, SQLModel


def _utcnow_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def naive_dt(**kwargs):
    """Match server.py: DB columns are timezone-naive UTC."""
    return Field(sa_type=DateTime(timezone=False), **kwargs)


class AttendanceDayStatus(str, Enum):
    PRESENT = "PRESENT"
    ABSENT = "ABSENT"
    LEAVE = "LEAVE"
    WFH = "WFH"
    HOLIDAY = "HOLIDAY"
    WEEKLY_OFF = "WEEKLY_OFF"


class PunctualityStatus(str, Enum):
    ON_TIME = "ON_TIME"
    UNDERTIME = "UNDERTIME"
    OVERTIME = "OVERTIME"


class RequestStatus(str, Enum):
    PENDING = "PENDING"
    APPROVED = "APPROVED"
    DENIED = "DENIED"


def _pg_enum(enum_cls: type[Enum], name: str) -> PG_ENUM:
    return PG_ENUM(
        enum_cls,
        name=name,
        values_callable=lambda obj: [e.value for e in obj],
        create_type=False,
    )


attendancedaystatus_enum = _pg_enum(AttendanceDayStatus, "attendancedaystatus")
punctualitystatus_enum = _pg_enum(PunctualityStatus, "punctualitystatus")
attendancerequeststatus_enum = _pg_enum(RequestStatus, "attendancerequeststatus")


class OfficeLocation(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str = Field(index=True)
    address: Optional[str] = None
    latitude: float
    longitude: float
    geofence_m: Optional[int] = Field(default=None)  # optional override; null = use policy
    is_active: bool = Field(default=True)
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class Holiday(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    # DB column name "date"; Python attr avoids clashing with datetime.date
    holiday_date: DateOnly = Field(
        sa_column=Column("date", Date, nullable=False, unique=True, index=True)
    )
    name: str
    is_optional: bool = Field(default=False)
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class AttendancePolicy(SQLModel, table=True):
    """Singleton workplace/attendance settings row."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    geofence_m: int = Field(default=100)
    require_selfie: bool = Field(default=True)
    approve_visits: bool = Field(default=True)
    checkout_approval: bool = Field(default=False)
    working_days: List[str] = Field(
        default_factory=lambda: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
        sa_column=Column(JSON, nullable=False),
    )
    std_hours: float = Field(default=8.0)
    day_hours: dict = Field(
        default_factory=lambda: {
            "MON": 8,
            "TUE": 8,
            "WED": 8,
            "THU": 8,
            "FRI": 8,
            "SAT": 4,
            "SUN": 0,
        },
        sa_column=Column(JSON, nullable=False),
    )
    saturday_off_weeks: List[int] = Field(
        default_factory=list,
        sa_column=Column(JSON, nullable=False),
    )
    grace_min: int = Field(default=30)
    annual_leave_quota: int = Field(default=24)
    leave_credit: str = Field(default="YEARLY")
    optional_holidays: int = Field(default=10)
    auto_leave: bool = Field(default=False)
    direct_wfh: bool = Field(default=False)
    allow_self_approval: bool = Field(default=False)
    tracking_start_date: Optional[DateOnly] = Field(
        default=None, sa_column=Column(Date, nullable=True)
    )
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class AttendanceDay(SQLModel, table=True):
    """Daily summary. Punch pairs live on AttendanceSession."""

    __table_args__ = (
        UniqueConstraint("staff_id", "date", name="uq_attendanceday_staff_date"),
    )

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    staff_id: str = Field(foreign_key="staff.id", index=True)
    work_date: DateOnly = Field(
        sa_column=Column("date", Date, nullable=False, index=True)
    )
    status: AttendanceDayStatus = Field(
        default=AttendanceDayStatus.ABSENT,
        sa_column=Column(attendancedaystatus_enum, nullable=False),
    )
    punctuality: Optional[PunctualityStatus] = Field(
        default=None,
        sa_column=Column(punctualitystatus_enum, nullable=True),
    )
    first_check_in_at: Optional[datetime] = naive_dt(default=None)
    last_check_out_at: Optional[datetime] = naive_dt(default=None)
    worked_minutes: Optional[float] = None  # sum of closed sessions
    away_minutes: Optional[float] = None  # gaps between sessions
    office_location_id: Optional[str] = Field(default=None, foreign_key="officelocation.id")
    checkout_approval_status: Optional[RequestStatus] = Field(
        default=None,
        sa_column=Column(attendancerequeststatus_enum, nullable=True),
    )
    checkout_decided_by: Optional[str] = Field(
        default=None, foreign_key="user.id"
    )
    checkout_decided_at: Optional[datetime] = naive_dt(default=None)
    checkout_decision_comment: Optional[str] = Field(
        default=None, sa_column=Column(Text, nullable=True)
    )
    notes: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class AttendanceSession(SQLModel, table=True):
    """One check-in → check-out pair within an AttendanceDay."""

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    attendance_day_id: str = Field(foreign_key="attendanceday.id", index=True)
    check_in_at: datetime = naive_dt()
    check_out_at: Optional[datetime] = naive_dt(default=None)
    check_in_lat: Optional[float] = None
    check_in_lng: Optional[float] = None
    office_location_id: Optional[str] = Field(
        default=None, foreign_key="officelocation.id"
    )
    check_in_selfie: Optional[str] = None
    check_out_lat: Optional[float] = None
    check_out_lng: Optional[float] = None
    check_out_selfie: Optional[str] = None
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)


class LeaveType(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    name: str = Field(index=True, unique=True)
    is_paid: bool = Field(default=True)
    counts_against_quota: bool = Field(default=True)
    is_active: bool = Field(default=True)
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class LeaveRequest(SQLModel, table=True):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    staff_id: str = Field(foreign_key="staff.id", index=True)
    leave_type_id: str = Field(foreign_key="leavetype.id", index=True)
    start_date: DateOnly = Field(sa_column=Column(Date, nullable=False))
    end_date: DateOnly = Field(sa_column=Column(Date, nullable=False))
    half_day: bool = Field(default=False)
    days: Optional[Decimal] = Field(default=None, sa_column=Column(Numeric(6, 2), nullable=True))
    reason: Optional[str] = None
    status: RequestStatus = Field(
        default=RequestStatus.PENDING,
        sa_column=Column(attendancerequeststatus_enum, nullable=False, index=True),
    )
    filed_by: Optional[str] = None
    decided_by: Optional[str] = None
    decided_at: Optional[datetime] = naive_dt(default=None)
    decision_comment: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class WfhRequest(SQLModel, table=True):
    """One WFH request row per staff calendar date."""

    __table_args__ = (
        UniqueConstraint("staff_id", "date", name="uq_wfhrequest_staff_date"),
    )

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    staff_id: str = Field(foreign_key="staff.id", index=True)
    work_date: DateOnly = Field(
        sa_column=Column("date", Date, nullable=False, index=True)
    )
    reason: Optional[str] = None
    status: RequestStatus = Field(
        default=RequestStatus.PENDING,
        sa_column=Column(attendancerequeststatus_enum, nullable=False, index=True),
    )
    filed_by: Optional[str] = None
    decided_by: Optional[str] = None
    decided_at: Optional[datetime] = naive_dt(default=None)
    decision_comment: Optional[str] = Field(default=None, sa_column=Column(Text, nullable=True))
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)


class LeaveBalance(SQLModel, table=True):
    __table_args__ = (
        UniqueConstraint("staff_id", "year", name="uq_leavebalance_staff_year"),
    )

    id: str = Field(default_factory=lambda: str(uuid.uuid4()), primary_key=True)
    staff_id: str = Field(foreign_key="staff.id", index=True)
    year: int = Field(index=True)
    entitled: float = Field(default=0.0)
    used: float = Field(default=0.0)
    unpaid: float = Field(default=0.0)
    created_at: datetime = naive_dt(default_factory=_utcnow_naive)
    updated_at: datetime = naive_dt(default_factory=_utcnow_naive)
