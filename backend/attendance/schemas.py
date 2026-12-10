"""Attendance request/response schemas."""

from __future__ import annotations

from datetime import date as DateOnly
from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


class AttendancePolicyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    geofence_m: int
    require_selfie: bool
    approve_visits: bool
    checkout_approval: bool
    working_days: List[str]
    std_hours: float
    day_hours: Dict[str, float]
    saturday_off_weeks: List[int]
    grace_min: int
    annual_leave_quota: int
    leave_credit: str
    optional_holidays: int
    auto_leave: bool
    direct_wfh: bool
    allow_self_approval: bool = False
    tracking_start_date: Optional[DateOnly] = None
    created_at: datetime
    updated_at: datetime


class EmployeePolicyOut(BaseModel):
    """Subset of policy fields safe for attendance (non-admin) users."""

    model_config = ConfigDict(from_attributes=True)

    require_selfie: bool
    day_hours: Dict[str, float]
    saturday_off_weeks: List[int]
    grace_min: int
    direct_wfh: bool


class AttendancePolicyUpdate(BaseModel):
    geofence_m: Optional[int] = Field(default=None, ge=0)
    require_selfie: Optional[bool] = None
    approve_visits: Optional[bool] = None
    checkout_approval: Optional[bool] = None
    working_days: Optional[List[str]] = None
    std_hours: Optional[float] = Field(default=None, gt=0)
    day_hours: Optional[Dict[str, float]] = None
    saturday_off_weeks: Optional[List[int]] = None
    grace_min: Optional[int] = Field(default=None, ge=0)
    annual_leave_quota: Optional[int] = Field(default=None, ge=0)
    leave_credit: Optional[str] = None
    optional_holidays: Optional[int] = Field(default=None, ge=0)
    auto_leave: Optional[bool] = None
    direct_wfh: Optional[bool] = None
    allow_self_approval: Optional[bool] = None
    tracking_start_date: Optional[DateOnly] = None

    @field_validator("working_days")
    @classmethod
    def _validate_working_days(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        if v is None:
            return v
        allowed = {"MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"}
        cleaned = [d.upper() for d in v]
        bad = [d for d in cleaned if d not in allowed]
        if bad:
            raise ValueError(f"Invalid working_days values: {bad}")
        return cleaned

    @field_validator("day_hours")
    @classmethod
    def _validate_day_hours(cls, v: Optional[Dict[str, Any]]) -> Optional[Dict[str, float]]:
        if v is None:
            return v
        allowed = {"MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"}
        out: Dict[str, float] = {}
        for key, val in v.items():
            k = str(key).upper()
            if k not in allowed:
                raise ValueError(f"Invalid day_hours key: {key}")
            hours = float(val)
            if hours < 0 or hours > 24:
                raise ValueError(f"day_hours[{k}] must be between 0 and 24")
            out[k] = hours
        return out

    @field_validator("saturday_off_weeks")
    @classmethod
    def _validate_saturday_off_weeks(cls, v: Optional[List[int]]) -> Optional[List[int]]:
        if v is None:
            return v
        cleaned = sorted({int(x) for x in v})
        bad = [x for x in cleaned if x < 1 or x > 5]
        if bad:
            raise ValueError(f"saturday_off_weeks must be 1–5, got {bad}")
        return cleaned


class OfficeLocationCreate(BaseModel):
    name: str = Field(min_length=1)
    address: Optional[str] = None
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    geofence_m: Optional[int] = Field(default=None, ge=0)
    is_active: bool = True


class OfficeLocationUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1)
    address: Optional[str] = None
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    geofence_m: Optional[int] = Field(default=None, ge=0)
    is_active: Optional[bool] = None


class OfficeLocationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    address: Optional[str] = None
    latitude: float
    longitude: float
    is_active: bool
    geofence_m: Optional[int] = None
    created_at: datetime
    updated_at: datetime


class OfficeLocationPublicOut(BaseModel):
    """Office picker fields for attendance (non-admin) users."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str


class HolidayCreate(BaseModel):
    date: DateOnly
    name: str = Field(min_length=1)
    is_optional: bool = False


class HolidayUpdate(BaseModel):
    date: Optional[DateOnly] = None
    name: Optional[str] = Field(default=None, min_length=1)
    is_optional: Optional[bool] = None


class HolidayOut(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: str
    date: DateOnly = Field(validation_alias="holiday_date")
    name: str
    is_optional: bool
    created_at: datetime
    updated_at: datetime


class LeaveTypeCreate(BaseModel):
    name: str = Field(min_length=1)
    is_paid: bool = True
    counts_against_quota: bool = True
    is_active: bool = True


class LeaveTypeUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1)
    is_paid: Optional[bool] = None
    counts_against_quota: Optional[bool] = None
    is_active: Optional[bool] = None


class LeaveTypeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    is_paid: bool
    counts_against_quota: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime


class CheckInRequest(BaseModel):
    office_location_id: str
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    selfie_url: Optional[str] = None


class CheckOutRequest(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    selfie_url: Optional[str] = None


class AttendanceSessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: str
    attendance_day_id: str
    check_in_at: datetime
    check_out_at: Optional[datetime] = None
    check_in_lat: Optional[float] = None
    check_in_lng: Optional[float] = None
    office_location_id: Optional[str] = Field(
        default=None, validation_alias="office_location_id"
    )
    location_id: Optional[str] = None
    check_in_selfie: Optional[str] = None
    check_out_lat: Optional[float] = None
    check_out_lng: Optional[float] = None
    check_out_selfie: Optional[str] = None
    created_at: datetime


class AttendanceDayOut(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: str
    staff_id: str
    date: DateOnly = Field(validation_alias="work_date")
    status: str
    punctuality: Optional[str] = None
    # Summary aliases used by Live Tracker / Reports / widget
    check_in_at: Optional[datetime] = Field(
        default=None, validation_alias="first_check_in_at"
    )
    check_out_at: Optional[datetime] = Field(
        default=None, validation_alias="last_check_out_at"
    )
    first_check_in_at: Optional[datetime] = None
    last_check_out_at: Optional[datetime] = None
    worked_minutes: Optional[float] = None
    away_minutes: Optional[float] = None
    worked_hours: Optional[float] = None  # derived: worked_minutes / 60
    open_check_in_at: Optional[datetime] = None  # current open session start (if any)
    office_location_id: Optional[str] = None
    checkout_approval_status: Optional[str] = None
    notes: Optional[str] = None
    session_count: int = 0
    has_open_session: bool = False
    sessions: List[AttendanceSessionOut] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class LeaveRequestCreate(BaseModel):
    leave_type_id: str
    start_date: DateOnly
    end_date: DateOnly
    half_day: bool = False
    reason: Optional[str] = None


class LeaveOnBehalfCreate(LeaveRequestCreate):
    staff_id: str


class LeaveRequestOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    staff_id: str
    leave_type_id: str
    start_date: DateOnly
    end_date: DateOnly
    half_day: bool
    days: Optional[float] = None
    reason: Optional[str] = None
    status: str
    filed_by: Optional[str] = None
    decided_by: Optional[str] = None
    decided_at: Optional[datetime] = None
    decision_comment: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    staff_name: Optional[str] = None
    leave_type_name: Optional[str] = None
    is_self_approved: Optional[bool] = None
    decided_by_label: Optional[str] = None
    decided_by_name: Optional[str] = None
    pending_with: Optional[str] = None


class WfhRequestCreate(BaseModel):
    dates: List[DateOnly] = Field(min_length=1)
    reason: Optional[str] = None


class WfhRequestOut(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: str
    staff_id: str
    date: DateOnly = Field(validation_alias="work_date")
    reason: Optional[str] = None
    status: str
    filed_by: Optional[str] = None
    decided_by: Optional[str] = None
    decided_at: Optional[datetime] = None
    decision_comment: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    staff_name: Optional[str] = None
    is_self_approved: Optional[bool] = None
    decided_by_label: Optional[str] = None
    decided_by_name: Optional[str] = None
    pending_with: Optional[str] = None


class CheckoutApprovalOut(BaseModel):
    """AttendanceDay projected as a checkout approval item."""

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: str
    staff_id: str
    date: DateOnly = Field(validation_alias="work_date")
    check_in_at: Optional[datetime] = Field(
        default=None, validation_alias="first_check_in_at"
    )
    check_out_at: Optional[datetime] = Field(
        default=None, validation_alias="last_check_out_at"
    )
    checkout_approval_status: Optional[str] = None
    office_location_id: Optional[str] = None
    worked_hours: Optional[float] = None
    worked_minutes: Optional[float] = None
    notes: Optional[str] = None
    decided_by: Optional[str] = Field(
        default=None, validation_alias="checkout_decided_by"
    )
    decided_at: Optional[datetime] = Field(
        default=None, validation_alias="checkout_decided_at"
    )
    decision_comment: Optional[str] = Field(
        default=None, validation_alias="checkout_decision_comment"
    )
    created_at: datetime
    updated_at: datetime
    staff_name: Optional[str] = None
    is_self_approved: Optional[bool] = None
    decided_by_label: Optional[str] = None
    decided_by_name: Optional[str] = None


class LeaveBalanceOut(BaseModel):
    year: int
    quota: float
    used: float
    pending: float
    left: float
    unpaid: float
    earned: float


class ApprovalDecision(BaseModel):
    comment: Optional[str] = None


class TodaySummaryOut(BaseModel):
    total_employees: int
    checked_in: int
    on_leave: int
    wfh: int


class LiveTotalsOut(BaseModel):
    total: int
    present: int
    absent: int
    on_leave: int
    wfh: int
    off: int


class LiveStaffRowOut(BaseModel):
    staff_id: str
    name: str
    status: str
    check_in_at: Optional[datetime] = None
    check_out_at: Optional[datetime] = None
    last_activity: Optional[str] = None
    worked_minutes: Optional[float] = None  # closed + open live (when date is today)
    worked_minutes_closed: Optional[float] = None
    has_open_session: bool = False
    open_check_in_at: Optional[datetime] = None
    punctuality: Optional[str] = None
    checkout_approval_status: Optional[str] = None


class LiveTrackerOut(BaseModel):
    date: DateOnly
    totals: LiveTotalsOut
    rows: List[LiveStaffRowOut]
